/** Technologies with an icon in TechIcon. */
export type TechName =
  | "next"
  | "react"
  | "stripe"
  | "python"
  | "postgres"
  | "whatsapp"
  | "openai"
  | "shopify"
  | "chart"
  | "astro"
  | "rust"
  | "wordpress"
  | "woocommerce"
  | "php";

export interface ProjectTech {
  name: TechName;
  /** What it does in this project. */
  use: string;
}

export interface Project {
  /** Sets the colours of its row, see ProjectRow.module.css. */
  id: string;
  name: string;
  summary: string;
  /** Desktop screenshot, 1440 x 1350. */
  image: string;
  /** Long phone screenshot, 440 x 4400. */
  mobile?: string;
  /** A diagram is shown whole in the details (a screenshot fills a browser frame). */
  imageKind?: "screenshot" | "diagram";
  /** Compressed brand/website icon with Apple rounded corners. */
  icon?: string;
  tech: readonly ProjectTech[];
  /** The longer story shown in the details; the summary is used without it. */
  description?: string;
  highlights?: readonly string[];
  /** The live site and the source code, shown as buttons in the details. */
  url?: string;
  repo?: string;
}
