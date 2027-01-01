declare module "@tryghost/admin-api" {
  interface GhostAdminAPIOptions {
    url: string;
    key: string;
    version: string;
  }

  interface GhostPost {
    id: string;
    title: string;
    html: string;
    status: "draft" | "published" | "scheduled";
    updated_at: string;
    url: string | null;
  }

  interface GhostMemberLabel {
    id?: string;
    name: string;
    slug?: string;
  }

  interface GhostMember {
    id: string;
    email: string;
    name?: string | null;
    labels?: GhostMemberLabel[];
  }

  class GhostAdminAPI {
    constructor(options: GhostAdminAPIOptions);
    posts: {
      browse(query: Record<string, unknown>): Promise<GhostPost[]>;
      read(query: { id: string }, options?: { formats?: string[] }): Promise<GhostPost>;
    };
    pages: {
      browse(query: Record<string, unknown>): Promise<GhostPost[]>;
      read(query: { id: string }, options?: { formats?: string[] }): Promise<GhostPost>;
    };
    members: {
      browse(query: Record<string, unknown>): Promise<GhostMember[]>;
      add(
        data: {
          email: string;
          name?: string | null;
          labels?: Array<string | { name: string }>;
        },
        queryParams?: Record<string, unknown>
      ): Promise<GhostMember>;
      edit(
        data: {
          id: string;
          name?: string | null;
          labels?: Array<string | { name: string }>;
        },
        queryParams?: Record<string, unknown>
      ): Promise<GhostMember>;
    };
  }

  export default GhostAdminAPI;
}
