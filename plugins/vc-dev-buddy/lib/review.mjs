// Pure parts of a review round on a pull request (bin/review.mjs): which threads are open, and whom to ask for
// a new look once the round is pushed.

// Review bots answer by themselves on the next push: asking them again does nothing.
const BOT = /\[bot\]$|^(copilot|copilot-pull-request-reviewer|sonarqubecloud|sonarcloud|github-actions|coderabbitai)$/i;
export const isBot = (who) => !who || who.__typename === "Bot" || BOT.test(who.login ?? "");

export function parsePr(ref) {
  const s = String(ref ?? "").trim();
  const m = s.match(/github\.com\/([\w.-]+)\/([\w.-]+)\/pull\/(\d+)/) ?? s.match(/^([\w.-]+)\/([\w.-]+)#(\d+)$/);
  return m ? { owner: m[1], name: m[2], number: Number(m[3]) } : null;
}

// The open threads of a pull request (graphql reviewThreads nodes), each with what the reviewer wrote first.
export function openThreads(nodes) {
  return (nodes ?? [])
    .filter((t) => !t.isResolved)
    .map((t) => {
      const [first] = t.comments?.nodes ?? [];
      return {
        id: t.id,
        path: t.path ?? null,
        line: t.line ?? null,
        outdated: Boolean(t.isOutdated),
        url: first?.url ?? null,
        author: first?.author?.login ?? null,
        bot: isBot(first?.author),
        body: String(first?.body ?? "").slice(0, 1500),
        replies: Math.max(0, (t.comments?.totalCount ?? 1) - 1),
      };
    });
}

// Whom to ask for a new look after a round: the people who opened the threads it answered, and anyone whose
// latest review asked for changes. Never the PR's author, never a bot.
export function reviewersToAsk({ threads = [], answered = [], latestReviews = [], author = null }) {
  const ids = new Set(answered);
  const people = [
    ...threads.filter((t) => ids.has(t.id)).map((t) => (t.bot ? null : t.author)),
    ...latestReviews.filter((r) => r.state === "CHANGES_REQUESTED" && !isBot(r.author)).map((r) => r.author?.login),
  ];
  return [...new Set(people.filter((p) => p && p !== author))];
}

// What people (not bots, not the author) remarked in a pull request's review threads, for learning from them:
// each thread's first remark, where, whether it was resolved, and the replies after it.
export function remarks(nodes, author) {
  return (nodes ?? [])
    .map((t) => {
      const [first, ...rest] = t.comments?.nodes ?? [];
      return { t, first, rest };
    })
    .filter(({ first }) => first && !isBot(first.author) && first.author?.login !== author)
    .map(({ t, first, rest }) => ({
      path: t.path ?? null,
      resolved: Boolean(t.isResolved),
      by: first.author?.login ?? null,
      body: String(first.body ?? "").trim(),
      url: first.url ?? null,
      replies: rest.map((c) => String(c.body ?? "").trim()).filter(Boolean),
    }));
}
