export type Entry = {
  id: string;
  location?: string | null;
  parentId: string;
  name: string;
  kind: string;
  mime: string;
  size: string;
  mediaStatus: string;
  hasPreview: boolean;
  hasIcon: boolean;
  updatedAt: string;
  trashedAt?: string;
};

export type Page = { items: Entry[]; nextCursor?: string; totalCount?: number };
