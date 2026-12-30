/* The groups of roles, named in words.json at the project root and passed in by
   next.config.ts. The bot decides which one a job belongs to. Restart the dev
   server after changing them. */

export interface FamilyInfo {
  key: string;
  label: string;
  /** How the filter says it: "design roles". */
  filter: string;
}

export const FAMILIES: FamilyInfo[] = JSON.parse(process.env.FAMILIES || "[]");

export type Family = string;

/** A family this site knows, whatever the database says. The last one is the
    catch-all. */
export function familyOf(raw: string | null | undefined): Family {
  return FAMILIES.find((f) => f.key === raw)?.key ?? FAMILIES[FAMILIES.length - 1]?.key ?? "general";
}
