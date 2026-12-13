export interface PortalPage {
  url: string;
  title: string;
  description: string;
  text: string;
  section: string;
  links: PortalLink[];
  tables: Array<{ title?: string; headers: string[]; rows: string[][] }>;
  fetchedAt: string;
}

export interface PortalLink {
  text: string;
  url: string;
  type: "navigation" | "download";
  domain: string;
  context?: string;
  publication?: string;
  year?: number;
  chapterNumber?: string;
  chapterName?: string;
}

export interface SearchResult {
  title: string;
  url: string;
  section: string;
  excerpt: string;
  score: number;
  tables?: Array<{ title?: string; headers: string[]; rows: string[][] }>;
}
