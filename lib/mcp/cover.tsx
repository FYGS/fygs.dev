import { ImageResponse } from "next/og";

/**
 * The cover the server draws for a course when the assistant has no image to send (docs/specs/mcp-authoring.md,
 * amendment 9): the course title and its category on a gradient, 1280 x 720. Nothing here comes from outside but the
 * title and two enum values, and the result is plain pixels.
 */

export const COVER_WIDTH = 1280;
export const COVER_HEIGHT = 720;

const PALETTE: Record<string, [string, string]> = {
  JAVASCRIPT: ["#b45309", "#facc15"],
  TYPESCRIPT: ["#1d4ed8", "#38bdf8"],
  FRONTEND: ["#be185d", "#fb923c"],
  BACKEND: ["#047857", "#34d399"],
  FULLSTACK: ["#6d28d9", "#f472b6"],
  CLOUD: ["#0369a1", "#67e8f9"],
  AI: ["#4338ca", "#c084fc"],
  DEVOPS: ["#0f766e", "#a3e635"],
  PRODUCTIVITY: ["#9a3412", "#fdba74"],
};

const CATEGORY_LABEL: Record<string, string> = {
  JAVASCRIPT: "JavaScript",
  TYPESCRIPT: "TypeScript",
  FRONTEND: "Frontend",
  BACKEND: "Backend",
  FULLSTACK: "Full-stack",
  CLOUD: "Cloud",
  AI: "Intelligence artificielle",
  DEVOPS: "DevOps",
  PRODUCTIVITY: "Productivité",
};

const LEVEL_LABEL: Record<string, string> = {
  BEGINNER: "Débutant",
  INTERMEDIATE: "Intermédiaire",
  ADVANCED: "Avancé",
  EXPERT: "Expert",
};

/** The title, shortened so that it always fits on three lines of the cover. */
export function coverTitle(title: string): string {
  const clean = title.replace(/\s+/g, " ").trim();
  return clean.length > 90 ? `${clean.slice(0, 87).trimEnd()}…` : clean;
}

/** A PNG of the cover. Runs in the Node runtime of the server (the font is the one `next/og` bundles). */
export async function renderCover(input: { title: string; category: string; level: string }): Promise<Buffer> {
  const [from, to] = PALETTE[input.category] ?? PALETTE.DEVOPS;
  const title = coverTitle(input.title);
  const response = new ImageResponse(
    (
      <div
        style={{
          width: "100%",
          height: "100%",
          display: "flex",
          flexDirection: "column",
          justifyContent: "space-between",
          padding: "72px",
          backgroundImage: `linear-gradient(135deg, ${from}, ${to})`,
          color: "#ffffff",
        }}
      >
        <div style={{ display: "flex", gap: "16px", fontSize: 30, fontWeight: 600 }}>
          <div style={{ display: "flex", padding: "8px 22px", borderRadius: 999, backgroundColor: "rgba(0,0,0,0.35)" }}>
            {CATEGORY_LABEL[input.category] ?? "Formation"}
          </div>
          <div style={{ display: "flex", padding: "8px 22px", borderRadius: 999, backgroundColor: "rgba(0,0,0,0.25)" }}>
            {LEVEL_LABEL[input.level] ?? ""}
          </div>
        </div>
        <div style={{ display: "flex", fontSize: title.length > 60 ? 64 : 80, fontWeight: 800, lineHeight: 1.1, textShadow: "0 2px 12px rgba(0,0,0,0.35)" }}>
          {title}
        </div>
        <div style={{ display: "flex", fontSize: 32, fontWeight: 600, opacity: 0.9 }}>fygs.dev</div>
      </div>
    ),
    { width: COVER_WIDTH, height: COVER_HEIGHT },
  );
  return Buffer.from(await response.arrayBuffer());
}
