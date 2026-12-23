import type { ThresholdMap, TrialThresholds } from "./trials";

export default function calculateScore(wr: number, time: number, { platinum, bronze }: TrialThresholds) {
    if (Math.pow((wr / time), 3) > 1) {
        return 1;
    }


    if (time > bronze) {
        return 0;
    }

    if (time > platinum) {
        return 0.3 * ((bronze - time) / (bronze - platinum));
    }

    // Only when the time, the record and platinum are all the same, which
    // would be 0/0 below.
    if (wr >= platinum) {
        return 1;
    }

    return (
        0.3 + 0.7 *
        ((Math.pow((wr / time), 3) - Math.pow((wr / platinum), 3)) /
            (1 - Math.pow((wr / platinum), 3)))
    )
}

// A trial's score by name, or null for a trial with no thresholds (not
// loaded yet, or not set).
export function scoreOnTrial(thresholds: ThresholdMap, trial: string, wr: number, time: number): number | null {
    const times = thresholds.get(trial);
    return times ? calculateScore(wr, time, times) : null;
}

/*
IF(time>bronze, 0, 
IF(time>platinum, 0.3*((bronze-time)/(bronze-platinum)), 
0.3+0.7*(((wr/time)^3-(wr/platinum)^3)/(1-(wr/platinum)^3))))), 0) 
*/
