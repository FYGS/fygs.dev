"use client";
import { CONTACT_ADDRESSES } from "@/lib/contact-addresses";
import { Card } from "@/components/ui/card";
import { ContactCard } from "./ContactCard";
import { Section } from "./Section";
import { SideProject, SideProjectProps } from "./SideProjects";
import { Work, WorkProps } from "./Work";
import { motion } from "framer-motion";
import {
  Briefcase,
  Code,
  Mail,
  LeafyGreenIcon,
  Building2,
  BrainCircuit,
  Network,
  Utensils,
  GraduationCap,
  LayoutPanelLeft,
  Fingerprint,
  Loader,
  Gift,
} from "lucide-react";
import { useIntlayer } from "next-intlayer";

// Define icon mapping
const iconMap = {
  LeafyGreenIcon,
  Building2,
  BrainCircuit,
  Network,
  Utensils,
  GraduationCap,
  LayoutPanelLeft,
  Fingerprint,
  Loader,
  Gift,
};

export const Status = () => {
  const content = useIntlayer("status");

  const WORKS: WorkProps[] = content.works.map((work) => ({
    image: work.image.value,
    title: work.title.value,
    role: work.role.value,
    date: work.date.value,
    url: work.url.value,
  }));

  const SIDE_PROJECTS: SideProjectProps[] = content.sideProjects.map(
    (project) => ({
      id: project.id.value,
      Logo: iconMap[project.logoId.value as keyof typeof iconMap],
      title: project.title.value,
      description: project.description.value,
      url: project.url.value,
    }),
  );

  return (
    <Section className="py-16 lg:py-24 relative overflow-hidden">
      <div className="absolute inset-0 bg-linear-to-br from-muted/30 via-background to-muted/20" />
      <div className="container max-w-7xl mx-auto px-4 relative">
        {/* Header */}
        <div className="text-center mb-16">
          <motion.div
            className="inline-flex items-center gap-2 px-4 py-2 rounded-full bg-primary/10 text-primary text-sm font-medium mb-4"
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.5 }}
          >
            <Code className="h-4 w-4" />
            {content.title.value}
          </motion.div>
          <motion.h2
            className="text-4xl lg:text-5xl font-bold mb-4 text-gradient-heading"
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: 0.1, duration: 0.5 }}
          >
            {content.subtitle.value}
          </motion.h2>
          <motion.p
            className="text-lg text-muted-foreground max-w-2xl mx-auto"
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: 0.2, duration: 0.5 }}
          >
            {content.description.value}
          </motion.p>
        </div>

        <div className="flex max-md:flex-col items-start gap-6">
          <div className="flex-3 w-full">
            <Card className="p-6 flex flex-col gap-4 w-full bg-card/80 backdrop-blur-sm border-border/50">
              <div className="flex items-center gap-2 mb-4 pb-4 border-b border-border/30">
                <Briefcase className="h-5 w-5 text-primary" />
                <h3 className="text-xl font-semibold text-foreground">
                  {content.sideProjectTitle.value}
                </h3>
              </div>
              <div className="flex flex-col gap-6 max-h-[600px] overflow-y-auto pr-4 scrollbar-thin scrollbar-track-transparent scrollbar-thumb-accent hover:scrollbar-thumb-accent/80">
                {SIDE_PROJECTS.map((project, index) => (
                  <SideProject
                    key={index}
                    id={project.id}
                    Logo={project.Logo}
                    title={project.title}
                    description={project.description}
                  />
                ))}
              </div>
            </Card>
          </div>
          <div className="flex-2 flex flex-col gap-6 w-full">
            <Card className="p-6 flex-1 bg-card/80 backdrop-blur-sm border-border/50">
              <div className="flex items-center gap-2 mb-4 pb-4 border-b border-border/30">
                <Briefcase className="h-5 w-5 text-primary" />
                <h3 className="text-xl font-semibold text-foreground">
                  {content.workTitle.value}
                </h3>
              </div>
              <div className="flex flex-col gap-6">
                {WORKS.map((work, index) => (
                  <Work key={index} {...work} />
                ))}
              </div>
            </Card>
            <Card className="p-6 flex-1 flex flex-col gap-4 bg-card/80 backdrop-blur-sm border-border/50">
              <div className="flex items-center gap-2 mb-4 pb-4 border-b border-border/30">
                <Mail className="h-5 w-5 text-primary" />
                <h3 className="text-xl font-semibold text-foreground">
                  {content.contactTitle.value}
                </h3>
              </div>
              <ContactCard
                url={`mailto:${CONTACT_ADDRESSES.contact}`}
                name={CONTACT_ADDRESSES.contact}
                description="Email me for any inquiries"
                image="/images/contact/email-avatar.webp"
                mediumImage="/images/contact/gmail.svg"
              />
              <ContactCard
                url="https://www.linkedin.com/in/fernandsoualo/"
                name="@fernandsoualo"
                description="Follow me on LinkedIn"
                image="/linkedin_profile_photo.jpeg"
                mediumImage="/images/contact/linkedin-badge.webp"
              />
              <ContactCard
                url="https://github.com/fygs"
                name="@fygsdev"
                description="Follow me on GitHub"
                image="/images/contact/github-avatar.webp"
                mediumImage="/images/contact/github-mark.webp"
              />
            </Card>
          </div>
        </div>
      </div>
    </Section>
  );
};
