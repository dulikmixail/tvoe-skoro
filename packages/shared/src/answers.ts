export interface MinuteRange {
  minMinutes: number;
  maxMinutes: number;
}

export interface Answer extends MinuteRange {
  questionId: string;
}

export type Relation = 'identical' | 'overlap' | 'disjoint';

export interface Comparison {
  questionId: string;
  yourRange: MinuteRange;
  partnerRange: MinuteRange;
  relation: Relation;
  intersection: MinuteRange | null;
}

export function compareRanges(
  a: MinuteRange,
  b: MinuteRange,
): { relation: Relation; intersection: MinuteRange | null } {
  const minMinutes = Math.max(a.minMinutes, b.minMinutes);
  const maxMinutes = Math.min(a.maxMinutes, b.maxMinutes);
  return {
    relation:
      a.minMinutes === b.minMinutes && a.maxMinutes === b.maxMinutes
        ? 'identical'
        : minMinutes <= maxMinutes
          ? 'overlap'
          : 'disjoint',
    intersection: minMinutes <= maxMinutes ? { minMinutes, maxMinutes } : null,
  };
}
