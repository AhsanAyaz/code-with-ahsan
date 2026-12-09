import { NextResponse } from 'next/server';
import { db } from '@/lib/firebaseAdmin';
import { socialReach } from '@/data/socialReach';

type CachedStats = {
  community: {
    mentors: number;
    mentees: number;
    activeMentorships: number;
    completedMentorships: number;
    averageRating: number;
  };
  social: typeof socialReach;
  cachedAt: string;
};

// In-memory cache
let statsCache: CachedStats | null = null;
let cacheTimestamp = 0;
const CACHE_TTL_MS = 5 * 60 * 1000; // 5 minutes

export const DEFAULT_COMMUNITY_MEMBERS_FALLBACK = 5900;

export function resolveDiscordMemberCount(
  firestoreCount?: number | null,
  apiCount?: number | null,
  staticCount?: number | null
): number {
  if (typeof firestoreCount === 'number' && Number.isFinite(firestoreCount) && firestoreCount > 0) {
    return firestoreCount;
  }
  if (typeof apiCount === 'number' && Number.isFinite(apiCount) && apiCount > 0) {
    return apiCount;
  }
  const fallback = typeof staticCount === 'number' && Number.isFinite(staticCount) ? staticCount : 0;
  return Math.max(fallback, DEFAULT_COMMUNITY_MEMBERS_FALLBACK);
}

export async function GET() {
  try {
    const now = Date.now();

    // Return cached data if still fresh
    if (statsCache && now - cacheTimestamp < CACHE_TTL_MS) {
      return NextResponse.json(statsCache, {
        status: 200,
        headers: {
          'Cache-Control': 'public, s-maxage=300, stale-while-revalidate=60',
        },
      });
    }

    // Query Firestore in parallel
    // platform_stats/discord fetch is isolated so its failure degrades to static fallback
    const platformStatsPromise = db.collection('platform_stats').doc('discord').get()
      .catch((err) => {
        console.error('platform_stats/discord fetch failed, using static fallback:', err);
        return null;
      });

    const [mentorsSnapshot, menteesSnapshot, sessionsSnapshot, ratingsSnapshot, discordStatsSnap] = await Promise.all([
      db.collection('mentorship_profiles')
        .where('roles', 'array-contains', 'mentor')
        .get(),
      db.collection('mentorship_profiles')
        .where('roles', 'array-contains', 'mentee')
        .get(),
      db.collection('mentorship_sessions').get(),
      db.collection('mentor_ratings').get(),
      platformStatsPromise,
    ]);

    const mentors = mentorsSnapshot.docs.filter(
      (d) => d.data().status === 'accepted'
    ).length;
    const mentees = menteesSnapshot.size;

    const activeMentorships = sessionsSnapshot.docs.filter(
      (d) => d.data().status === 'active'
    ).length;
    const completedMentorships = sessionsSnapshot.docs.filter(
      (d) => d.data().status === 'completed'
    ).length;

    const ratingsSum = ratingsSnapshot.docs.reduce((sum, doc) => {
      const rating = doc.data().rating;
      return typeof rating === 'number' ? sum + rating : sum;
    }, 0);
    const totalRatings = ratingsSnapshot.size;
    const averageRating = totalRatings > 0 ? Math.round((ratingsSum / totalRatings) * 10) / 10 : 0;

    // Resolve live Discord count from Firestore doc or Discord API, falling back to 5900+ minimum
    let firestoreLiveCount: number | null = null;
    try {
      if (discordStatsSnap && discordStatsSnap.exists) {
        const data = discordStatsSnap.data();
        const liveCount = data?.memberCount;
        if (typeof liveCount === 'number' && Number.isFinite(liveCount) && liveCount > 0) {
          firestoreLiveCount = liveCount;
        }
      }
    } catch (e) {
      console.error('platform_stats/discord merge failed, using static fallback:', e);
    }

    let discordApiCount: number | null = null;
    if (!firestoreLiveCount && process.env.DISCORD_BOT_TOKEN && process.env.DISCORD_GUILD_ID) {
      try {
        const discordRes = await fetch(
          `https://discord.com/api/v10/guilds/${process.env.DISCORD_GUILD_ID}?with_counts=true`,
          {
            headers: {
              Authorization: `Bot ${process.env.DISCORD_BOT_TOKEN}`,
            },
            next: { revalidate: 300 },
          }
        );
        if (discordRes.ok) {
          const guildData = await discordRes.json();
          const approxCount = guildData?.approximate_member_count;
          if (typeof approxCount === 'number' && Number.isFinite(approxCount) && approxCount > 0) {
            discordApiCount = approxCount;
          }
        }
      } catch (err) {
        console.error('Discord API guild fetch failed, falling back to static count:', err);
      }
    }

    const resolvedDiscordCount = resolveDiscordMemberCount(
      firestoreLiveCount,
      discordApiCount,
      socialReach.discord?.count
    );

    const mergedSocial: typeof socialReach = {
      ...socialReach,
      discord: {
        ...socialReach.discord,
        count: resolvedDiscordCount,
      },
    };

    const cachedAt = new Date().toISOString();

    statsCache = {
      community: {
        mentors,
        mentees,
        activeMentorships,
        completedMentorships,
        averageRating,
      },
      social: mergedSocial,
      cachedAt,
    };
    cacheTimestamp = now;

    return NextResponse.json(statsCache, {
      status: 200,
      headers: {
        'Cache-Control': 'public, s-maxage=300, stale-while-revalidate=60',
      },
    });
  } catch (error) {
    console.error('Error fetching stats:', error);
    return NextResponse.json({ error: 'Failed to fetch stats' }, { status: 500 });
  }
}
