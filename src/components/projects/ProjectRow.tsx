"use client";

import Image from "next/image";
import { useEffect, useRef } from "react";
import { Button } from "@/components/ui/Button";
import { Dialog, DialogTrigger } from "@/components/ui/Dialog";
import { Reveal } from "@/components/visuals/Reveal";
import { useI18n } from "@/i18n/I18nProvider";
import type { Project } from "@/types/projects";
import { Phone } from "./Phone";
import { ProjectDetailsDialog } from "./ProjectDetailsDialog";
import { TechIcon, techLabels } from "./TechIcon";
import styles from "./ProjectRow.module.css";

/** A project across the whole page: text on one side, screenshots on the other. */
export function ProjectRow({ project, flip = false }: { project: Project; flip?: boolean }) {
  const { t } = useI18n();
  const labels = t.home.projectDetails;
  const ref = useRef<HTMLElement>(null);

  // The phone only scrolls while its row is on screen
  useEffect(() => {
    const row = ref.current;
    if (!row) return;
    const observer = new IntersectionObserver(([entry]) => {
      row.toggleAttribute("data-live", entry?.isIntersecting ?? false);
    });
    observer.observe(row);
    return () => observer.disconnect();
  }, []);

  return (
    <article ref={ref} className={styles.row} data-project={project.id} data-flip={flip || undefined}>
      <Reveal from={flip ? "left" : "right"} className={styles.shot}>
        <Image
          src={project.image}
          alt=""
          fill
          unoptimized
          className={project.imageKind === "diagram" ? styles.diagram : styles.picture}
        />
      </Reveal>
      <div className={styles.fade} aria-hidden="true" />

      <div className={styles.inner}>
        <Reveal from={flip ? "right" : "left"} className={styles.text}>
          <h3 className={styles.name}>
            {project.icon && (
              <Image
                src={project.icon}
                alt=""
                width={44}
                height={44}
                className={styles.icon}
                unoptimized={project.icon.endsWith(".svg")}
              />
            )}
            {project.name}
          </h3>
          <p className={styles.summary}>{project.summary}</p>

          <div className={styles.foot}>
            <ul role="list" className={styles.tech}>
              {project.tech.map(({ name, use }) => (
                <li key={name} className={styles.techItem}>
                  <span className={styles.techMark} data-tech={name}>
                    <TechIcon name={name} size={20} />
                  </span>
                  <span className={styles.techText}>
                    <strong>{techLabels[name]}</strong>
                    <span>{use}</span>
                  </span>
                </li>
              ))}
            </ul>

            <div className={styles.actions}>
              <Dialog>
                <DialogTrigger asChild>
                  <Button variant="glow">{labels.open}</Button>
                </DialogTrigger>
                <ProjectDetailsDialog project={project} />
              </Dialog>
              {(project.url ?? project.repo) && (
                <Button asChild variant="gold">
                  <a href={project.url ?? project.repo} target="_blank" rel="noopener noreferrer">
                    {project.url ? labels.visitSite : labels.viewCode}
                  </a>
                </Button>
              )}
            </div>
          </div>
        </Reveal>

        {project.mobile && (
          <Reveal from="up" delay={140} className={styles.phone}>
            <Phone src={project.mobile} />
          </Reveal>
        )}
      </div>
    </article>
  );
}
