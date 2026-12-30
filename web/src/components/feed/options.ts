/* The choices each filter offers, as [value, words]. */

import type { Filters, Sort } from "./model";

type Option = [value: string, words: string];

export const AGES: Option[] = [
  ["", "any time"],
  ["1", "in the past 24 hours"],
  ["3", "in the past 3 days"],
  ["7", "in the past 7 days"],
];
export const MODES: Option[] = [
  ["", "any work mode"],
  ["remote", "remote"],
  ["hybrid", "hybrid"],
  ["onsite", "on site"],
];
export const SOURCES: Option[] = [
  ["", "any source"],
  ["ats", "company job boards"],
  ["simplify", "Simplify"],
  ["coawp", "coawp"],
  ["jobright", "Jobright"],
];
export const SORTS: [Sort, string][] = [
  ["smart", "New and preferred first"],
  ["found", "Most recently found first"],
  ["newest", "Newest posted first"],
  ["pay", "Highest pay first"],
  ["company", "Company, A to Z"],
];
export const VIEWS: [Filters["view"], string][] = [
  ["inbox", "Inbox"],
  ["preferred", "Preferred"],
  ["all", "All open"],
  ["passed", "Passed"],
];
export const ONLY = [
  ["undergrad", "undergrad OK"],
  ["open", "no citizenship rule"],
  ["pay", "pay listed"],
] as const;
