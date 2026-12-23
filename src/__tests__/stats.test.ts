import { describe, it, expect } from 'vitest';
import {
  DEFAULT_COMMUNITY_MEMBERS_FALLBACK,
  resolveDiscordMemberCount,
} from '@/app/api/stats/route';
import { socialReach } from '@/data/socialReach';
import { formatCommunityMemberCount } from '@/components/HomeFAQ';

describe('resolveDiscordMemberCount', () => {
  it('prefers firestore live count when present and valid', () => {
    const result = resolveDiscordMemberCount(6100, 6050, 4300);
    expect(result).toBe(6100);
  });

  it('uses discord api count when firestore count is missing', () => {
    const result = resolveDiscordMemberCount(null, 5950, 4300);
    expect(result).toBe(5950);
  });

  it('falls back to default minimum 5900 if static count is lower', () => {
    const result = resolveDiscordMemberCount(null, null, 4300);
    expect(result).toBe(DEFAULT_COMMUNITY_MEMBERS_FALLBACK);
    expect(result).toBe(5900);
  });

  it('uses static count if higher than 5900 fallback when live counts are missing', () => {
    const result = resolveDiscordMemberCount(null, null, 6200);
    expect(result).toBe(6200);
  });

  it('falls back to default 5900 if static count is missing or invalid', () => {
    const result = resolveDiscordMemberCount(undefined, undefined, undefined);
    expect(result).toBe(5900);
  });
});

describe('HomeFAQ community member count formatting', () => {
  it('uses at least 5900 for static socialReach discord fallback', () => {
    expect(socialReach.discord.count).toBeGreaterThanOrEqual(5900);
  });

  it('formats default fallback as 5,900+', () => {
    expect(formatCommunityMemberCount(undefined)).toBe('5,900+');
    expect(formatCommunityMemberCount(5900)).toBe('5,900+');
  });

  it('floors live member counts to the nearest hundred with + suffix', () => {
    expect(formatCommunityMemberCount(5987)).toBe('5,900+');
    expect(formatCommunityMemberCount(6142)).toBe('6,100+');
  });
});
