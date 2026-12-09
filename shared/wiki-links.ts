import type { CollectivePage } from "./collectives";
import type { PageProperties } from "./properties";

export type WikiLinkRef = {
  target: string;
  label?: string;
};

/** Page fields used for Obsidian-style wiki-link resolution. */
export type WikiLinkResolvablePage = Pick<CollectivePage, "id" | "title"> &
  Partial<Pick<CollectivePage, "filePath" | "fileName">> & {
    aliases?: string[];
  };

const WIKI_LINK_PATTERN = /\[\[([^\]|#]+)(?:#([^\]|]+))?(?:\|([^\]]+))?\]\]/g;

export function parseWikiLink(raw: string): WikiLinkRef | null {
  const match = /^\[\[([^\]|#]+)(?:#([^\]|]+))?(?:\|([^\]]+))?\]\]$/.exec(raw.trim());

  if (!match) {
    return null;
  }

  const target = match[1]?.trim() ?? "";

  const label = match[3]?.trim();

  if (!target) {
    return null;
  }

  return label ? { target, label } : { target };
}

export function serializeWikiLink(ref: WikiLinkRef): string {
  const target = ref.target.trim();

  if (!target) {
    return "";
  }

  const label = ref.label?.trim();

  if (label && label !== target) {
    return `[[${target}|${label}]]`;
  }

  return `[[${target}]]`;
}

function stripCodeRegions(markdown: string) {
  let stripped = markdown.replace(/```[\s\S]*?```/g, (block) => " ".repeat(block.length));

  stripped = stripped.replace(/`[^`\n]+`/g, (block) => " ".repeat(block.length));

  return stripped;
}

export function extractWikiLinks(markdown: string): WikiLinkRef[] {
  const links: WikiLinkRef[] = [];

  const searchable = stripCodeRegions(markdown ?? "");

  for (const match of searchable.matchAll(WIKI_LINK_PATTERN)) {
    const target = match[1]?.trim() ?? "";

    const label = match[3]?.trim();

    if (!target) {
      continue;
    }

    links.push(label ? { target, label } : { target });
  }

  return links;
}

/** Strip a trailing `.md` and normalize separators/case for lookups. */
export function normalizeWikiLinkTarget(title: string) {
  const trimmed = title.trim().replace(/\\/g, "/").replace(/\.md$/i, "");

  return trimmed.toLocaleLowerCase();
}

export function aliasesFromProperties(properties: PageProperties | undefined): string[] {
  const aliases: string[] = [];

  const rawAliases = properties?.aliases;

  if (typeof rawAliases === "string" && rawAliases.trim()) {
    aliases.push(rawAliases.trim());
  }

  if (Array.isArray(rawAliases)) {
    for (const entry of rawAliases) {
      const alias = String(entry).trim();

      if (alias) {
        aliases.push(alias);
      }
    }
  }

  return aliases;
}

function pageNoteName(page: WikiLinkResolvablePage) {
  if (page.title?.trim()) {
    return page.title.trim();
  }

  const fileName = page.fileName?.trim() ?? "";

  return fileName.replace(/\.md$/i, "");
}

/** Vault-relative path key: `folder/subfolder/note` (lowercase, no `.md`). */
export function pageWikiPathKey(page: WikiLinkResolvablePage) {
  const noteName = pageNoteName(page);

  const folder = (page.filePath ?? "")
    .trim()
    .replace(/\\/g, "/")
    .replace(/^\/+|\/+$/g, "");

  const combined = folder ? `${folder}/${noteName}` : noteName;

  return normalizeWikiLinkTarget(combined);
}

function firstMatch(
  pages: WikiLinkResolvablePage[] | undefined,
): Pick<CollectivePage, "id" | "title"> | null {
  const page = pages?.[0];

  return page ? { id: page.id, title: page.title } : null;
}

/**
 * Build a resolver that maps wiki-link targets to pages like Obsidian:
 * case-insensitive, optional `.md`, path (`Folder/Note`) or unique note name / alias.
 * Build once and reuse when resolving many targets against the same pages.
 */
export function createWikiLinkResolver(pages: WikiLinkResolvablePage[]) {
  const byPath = new Map<string, WikiLinkResolvablePage>();

  const byName = new Map<string, WikiLinkResolvablePage[]>();

  for (const page of pages) {
    const pathKey = pageWikiPathKey(page);

    if (pathKey && !byPath.has(pathKey)) {
      byPath.set(pathKey, page);
    }

    const nameKeys = new Set<string>();

    const titleKey = normalizeWikiLinkTarget(pageNoteName(page));

    if (titleKey) {
      nameKeys.add(titleKey);
    }

    for (const alias of page.aliases ?? []) {
      const key = normalizeWikiLinkTarget(alias);

      if (key) {
        nameKeys.add(key);
      }
    }

    for (const key of nameKeys) {
      const bucket = byName.get(key);

      if (bucket) {
        if (!bucket.some((entry) => entry.id === page.id)) {
          bucket.push(page);
        }
      } else {
        byName.set(key, [page]);
      }
    }
  }

  return (target: string): Pick<CollectivePage, "id" | "title"> | null => {
    const normalizedTarget = normalizeWikiLinkTarget(target);

    if (!normalizedTarget) {
      return null;
    }

    if (normalizedTarget.includes("/")) {
      const pathHit = byPath.get(normalizedTarget);

      if (pathHit) {
        return { id: pathHit.id, title: pathHit.title };
      }

      // Last path segment as note name (Obsidian-style shorthand).
      const basename = normalizedTarget.slice(normalizedTarget.lastIndexOf("/") + 1);

      return firstMatch(byName.get(basename));
    }

    return firstMatch(byName.get(normalizedTarget));
  };
}

export function resolveWikiLinkTarget(
  target: string,
  pages: WikiLinkResolvablePage[],
): Pick<CollectivePage, "id" | "title"> | null {
  return createWikiLinkResolver(pages)(target);
}

export function wikiLinkDisplayLabel(ref: WikiLinkRef): string {
  return ref.label?.trim() || ref.target.trim();
}

export function isWikiLinkResolved(ref: WikiLinkRef, pages: WikiLinkResolvablePage[]): boolean {
  return resolveWikiLinkTarget(ref.target, pages) !== null;
}

export function extractWikiLinkTargets(body: string) {
  const targets: string[] = [];

  const searchable = stripCodeRegions(body ?? "");

  for (const match of searchable.matchAll(WIKI_LINK_PATTERN)) {
    const target = match[1]?.trim();

    if (target) {
      targets.push(target);
    }
  }

  return targets;
}
