import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import sharp from "sharp";
import { db } from "@/lib/db";
import { updateCourseInfo } from "@/lib/curriculum/courses";
import { imageStorage, isImageStorageConfigured } from "@/lib/image-storage";
import { detectImageType } from "@/lib/media/image-signature";
import { QuotaExceededError, quotaMessage, releaseMedia, reserveMedia } from "@/lib/media/quota";
import { renderCover } from "./cover";
import { dryRun, failure, id, json, resolveWritable, runWrite, writeAnnotations } from "./write-core";
import type { McpPrincipal } from "./token";

/**
 * Tags and cover images (docs/specs/mcp-authoring.md, amendment 9).
 *
 * `create_tag` adds a tag to the vocabulary shared by the whole site, so it is narrow: a plain short name, no two names
 * that differ only by case, and a ceiling on the vocabulary. `set_course_cover` gives a draft course its cover, either
 * drawn by the server from the title (nothing to send) or from an image the assistant provides, which is decoded,
 * cropped and re-encoded as WebP so that nothing of the original file is kept.
 */

export const MAX_TAGS = 80;
const TAG_NAME = /^[\p{L}\p{N}][\p{L}\p{N} +#.&'’/-]{1,29}$/u;
const HEX = /^#[0-9a-fA-F]{6}$/;
export const COVER_MAX_BASE64 = 4_000_000;
/** Covers drawn by the server are named with this prefix, so that the audit can ask a human to replace them. */
export const DRAFT_COVER_PREFIX = "draft-cover";
const COVER_MAX_INPUT_PIXELS = 40_000_000;

export const normalizeTagName = (name: string) => name.replace(/\s+/g, " ").trim();

export function registerAssetWriteTools(server: McpServer, principal: McpPrincipal): void {
  server.registerTool(
    "create_tag",
    {
      title: "Créer une étiquette",
      description:
        "Ajoute une étiquette au vocabulaire partagé par tout le site (2 à 30 caractères : lettres, chiffres, espace, + # . & ' / -). Vérifiez d'abord list_tags : une étiquette qui existe déjà, même avec une autre casse, est renvoyée telle quelle au lieu d'être recréée. Attachez-la ensuite à une formation avec set_course_tags.",
      inputSchema: {
        name: z.string().min(2).max(40),
        color: z.string().regex(HEX).optional().describe("Couleur #RRGGBB, facultative"),
        dryRun,
      },
      annotations: writeAnnotations,
    },
    async ({ name, color, dryRun: dry }) => {
      const clean = normalizeTagName(name);
      if (!TAG_NAME.test(clean)) return failure("Nom d'étiquette refusé : 2 à 30 caractères, lettres, chiffres, espace et + # . & ' / - seulement.");
      const existing = await db.tag.findFirst({ where: { name: { equals: clean, mode: "insensitive" } }, select: { id: true, name: true } });
      if (existing) return json({ created: false, tag: existing, note: "Cette étiquette existe déjà : utilisez cet identifiant." });
      if ((await db.tag.count()) >= MAX_TAGS) return failure(`Le vocabulaire compte déjà ${MAX_TAGS} étiquettes : réutilisez-en une avec list_tags.`);
      return runWrite({
        tool: "create_tag",
        principal,
        dryRun: dry,
        plan: { name: clean, ...(color ? { color } : {}) },
        targetType: "Tag",
        execute: async () => {
          try {
            const tag = await db.tag.create({ data: { name: clean, ...(color ? { color } : {}) }, select: { id: true, name: true, color: true } });
            return { success: true, created: true, tag };
          } catch {
            // two calls at once: the unique name wins, the loser reads the winner
            const raced = await db.tag.findFirst({ where: { name: { equals: clean, mode: "insensitive" } }, select: { id: true, name: true } });
            return raced ? { success: true, created: false, tag: raced } : { success: false, error: "L'étiquette n'a pas pu être créée." };
          }
        },
      });
    },
  );

  server.registerTool(
    "set_course_cover",
    {
      title: "Définir la couverture d'une formation",
      description:
        "Donne une image de couverture (1280 x 720) à une formation en brouillon. Préférez une vraie image (imageBase64) : demandez-en une à l'utilisateur ou générez-en une si votre client sait le faire. Sans imageBase64, le serveur dessine une couverture provisoire très simple (titre, catégorie, niveau) que l'audit fait remplacer avant publication. Avec imageBase64 (PNG, JPEG, GIF ou WebP encodé en base64, 3 Mo environ au plus), l'image est recadrée et réencodée en WebP : seul son contenu visuel est conservé.",
      inputSchema: {
        courseId: id,
        imageBase64: z.string().min(100).max(COVER_MAX_BASE64).optional().describe("Image à utiliser ; absente : couverture dessinée par le serveur"),
        dryRun,
      },
      annotations: writeAnnotations,
    },
    async ({ courseId, imageBase64, dryRun: dry }) => {
      const resolved = await resolveWritable(principal, { courseId });
      if (!resolved.ok) return failure(resolved.error);
      if (!isImageStorageConfigured()) return failure("Le stockage d'images n'est pas disponible : réessayez plus tard ou ajoutez la couverture dans le builder.");

      let source: Buffer | null = null;
      if (imageBase64) {
        source = Buffer.from(imageBase64, "base64");
        if (source.length === 0 || !detectImageType(source)) return failure("Image refusée : PNG, JPEG, GIF ou WebP attendu, encodé en base64.");
      }

      return runWrite({
        tool: "set_course_cover",
        principal,
        dryRun: dry,
        plan: { courseId, mode: source ? "image fournie, recadrée en 1280 x 720 (WebP)" : "couverture dessinée par le serveur (PNG 1280 x 720)" },
        target: resolved.target,
        targetType: "Course",
        execute: async () => {
          const course = await db.course.findUnique({ where: { id: courseId }, select: { title: true, category: true, level: true } });
          if (!course) return { success: false, error: "Formation introuvable." };

          let bytes: Buffer;
          let type: "image/webp" | "image/png";
          try {
            if (source) {
              bytes = await sharp(source, { limitInputPixels: COVER_MAX_INPUT_PIXELS, failOn: "error" })
                .rotate()
                .resize(1280, 720, { fit: "cover" })
                .webp({ quality: 82 })
                .toBuffer();
              type = "image/webp";
            } else {
              bytes = await renderCover(course);
              type = "image/png";
            }
          } catch {
            return { success: false, error: "L'image n'a pas pu être lue ou dessinée : essayez un autre fichier." };
          }

          const objectName = `courses/${source ? "cover" : DRAFT_COVER_PREFIX}_${Date.now()}_${crypto.randomUUID().replace(/-/g, "").slice(0, 12)}.${type === "image/webp" ? "webp" : "png"}`;
          try {
            await reserveMedia({ key: objectName, userId: principal.user.id, role: principal.user.role, kind: "IMAGE", contentType: type, sizeBytes: bytes.length });
          } catch (error) {
            if (error instanceof QuotaExceededError) return { success: false, error: quotaMessage(error.kind, error.limit) };
            throw error;
          }
          try {
            await imageStorage.initialize();
            const url = await imageStorage.putImage(objectName, bytes, type);
            const result = await updateCourseInfo(courseId, { thumbnail: url });
            if (!result.success) {
              await releaseMedia(objectName);
              return result;
            }
            return { success: true, thumbnail: url };
          } catch {
            await releaseMedia(objectName);
            return { success: false, error: "L'envoi de l'image a échoué. Réessayez dans un instant." };
          }
        },
      });
    },
  );
}
