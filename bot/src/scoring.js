// Trial scores and tiers, ported from the site (src/lib/calc-score.ts and
// src/lib/tiers.ts). The Pi only checks out bot/, so the bot can't import
// them. The platinum and bronze times aren't here: they come from the site
// with the trial list (trials.js), so changing them there is enough.

// `trial` is an entry from getTrials(). One without its times shows no score
// rather than a wrong one.
export function trialScore(wrTime, time, trial) {
    const wr = Number(wrTime);
    const t = Number(time);
    const plat = trial?.platinum;
    const bronze = trial?.bronze;
    if (!(wr > 0) || !(t > 0) || !(plat > 0) || !(bronze > plat)) return null;

    if ((wr / t) ** 3 > 1) return 1;
    if (t > bronze) return 0;
    if (t > plat) return 0.3 * ((bronze - t) / (bronze - plat));
    // Only when the time, the record and platinum are all the same (0/0 below).
    if (wr >= plat) return 1;

    return 0.3 + 0.7 * (((wr / t) ** 3 - (wr / plat) ** 3) / (1 - (wr / plat) ** 3));
}

// Lowest first; a player is in the highest tier whose min they have reached.
// Colors are the site's --tier-* tokens.
export const TIERS = [
    { name: 'Unranked', min: 0, color: '#9e9e9e' },
    { name: 'Platinum', min: 0.3, color: '#61d5c0' },
    { name: 'Diamond', min: 0.4, color: '#69c1fc' },
    { name: 'Master III', min: 0.5, color: '#bf9bfc' },
    { name: 'Master II', min: 0.6, color: '#bf9bfc' },
    { name: 'Master I', min: 0.7, color: '#bf9bfc' },
    { name: 'Elite', min: 0.8, color: '#ff8880' },
    { name: 'Router', min: 0.9, color: '#ff8ccd' },
];

export function tierForScore(score) {
    const value = Number(score) || 0;
    let match = TIERS[0];
    for (const tier of TIERS) {
        if (value >= tier.min) match = tier;
        else break;
    }
    return match;
}

export function nextTier(score) {
    const value = Number(score) || 0;
    const next = TIERS.find((tier) => tier.min > value);
    return next ? { tier: next, needed: Number((next.min - value).toFixed(3)) } : null;
}
