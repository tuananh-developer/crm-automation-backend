import { Injectable, Logger } from '@nestjs/common';

export interface AccountHealthInput {
  engagement: number | null;
  feedback: number | null;
  openIssues: number | null;
  followUpCompletion: number | null;
}

export interface AccountHealthResult {
  score: number;
  status: 'HEALTHY' | 'GOOD' | 'AT_RISK' | 'CRITICAL' | 'INSUFFICIENT_DATA';
  policyVersion: string;
  breakdown: {
    engagement: number | null;
    feedback: number | null;
    openIssues: number | null;
    followUpCompletion: number | null;
    weights: {
      engagement: number;
      feedback: number;
      openIssues: number;
      followUpCompletion: number;
    };
  };
  evidence: string[];
  missingData: string[];
}

export const ACCOUNT_HEALTH_POLICY_VERSION = 'v1';

export const ACCOUNT_HEALTH_WEIGHTS = {
  engagement: 0.3,
  feedback: 0.25,
  openIssues: 0.25,
  followUpCompletion: 0.2,
};

@Injectable()
export class AccountHealthService {
  private readonly logger = new Logger(AccountHealthService.name);

  calculate(
    input: AccountHealthInput,
    evidenceInput?: string[],
  ): AccountHealthResult {
    const missingData: string[] = [];
    if (input.engagement === null || input.engagement === undefined) {
      missingData.push('engagement');
    }
    if (input.feedback === null || input.feedback === undefined) {
      missingData.push('feedback');
    }
    if (input.openIssues === null || input.openIssues === undefined) {
      missingData.push('openIssues');
    }
    if (
      input.followUpCompletion === null ||
      input.followUpCompletion === undefined
    ) {
      missingData.push('followUpCompletion');
    }

    const availableMetrics = (
      Object.keys(ACCOUNT_HEALTH_WEIGHTS) as Array<
        keyof typeof ACCOUNT_HEALTH_WEIGHTS
      >
    ).filter((key) => input[key] !== null && input[key] !== undefined);

    // The SRS requires at least two meaningful components. One signal alone
    // is not sufficient evidence for an account-wide health score.
    if (availableMetrics.length < 2) {
      return {
        score: 0,
        status: 'INSUFFICIENT_DATA',
        policyVersion: ACCOUNT_HEALTH_POLICY_VERSION,
        breakdown: {
          engagement: input.engagement ?? null,
          feedback: input.feedback ?? null,
          openIssues: input.openIssues ?? null,
          followUpCompletion: input.followUpCompletion ?? null,
          weights: ACCOUNT_HEALTH_WEIGHTS,
        },
        evidence: evidenceInput ?? [],
        missingData,
      };
    }

    const engagement =
      input.engagement === null || input.engagement === undefined
        ? null
        : Math.min(100, Math.max(0, input.engagement));
    const feedback =
      input.feedback === null || input.feedback === undefined
        ? null
        : Math.min(100, Math.max(0, input.feedback));
    const openIssues =
      input.openIssues === null || input.openIssues === undefined
        ? null
        : Math.min(100, Math.max(0, input.openIssues));
    const followUpCompletion =
      input.followUpCompletion === null ||
      input.followUpCompletion === undefined
        ? null
        : Math.min(100, Math.max(0, input.followUpCompletion));

    const availableWeight = availableMetrics.reduce(
      (sum, key) => sum + ACCOUNT_HEALTH_WEIGHTS[key],
      0,
    );
    const normalizedWeights = {
      engagement: engagement === null
        ? 0
        : ACCOUNT_HEALTH_WEIGHTS.engagement / availableWeight,
      feedback: feedback === null
        ? 0
        : ACCOUNT_HEALTH_WEIGHTS.feedback / availableWeight,
      openIssues: openIssues === null
        ? 0
        : ACCOUNT_HEALTH_WEIGHTS.openIssues / availableWeight,
      followUpCompletion: followUpCompletion === null
        ? 0
        : ACCOUNT_HEALTH_WEIGHTS.followUpCompletion / availableWeight,
    };

    const score = Math.round(
      (engagement ?? 0) * normalizedWeights.engagement +
        (feedback ?? 0) * normalizedWeights.feedback +
        (openIssues ?? 0) * normalizedWeights.openIssues +
        (followUpCompletion ?? 0) * normalizedWeights.followUpCompletion,
    );

    let status: AccountHealthResult['status'];
    if (score >= 80) status = 'HEALTHY';
    else if (score >= 60) status = 'GOOD';
    else if (score >= 40) status = 'AT_RISK';
    else status = 'CRITICAL';

    const evidence: string[] =
      evidenceInput && evidenceInput.length > 0
        ? evidenceInput
        : [
            ...(engagement === null ? [] : [`Engagement score: ${engagement}/100 (normalized weight: ${(normalizedWeights.engagement * 100).toFixed(2)}%)`]),
            ...(feedback === null ? [] : [`Feedback score: ${feedback}/100 (normalized weight: ${(normalizedWeights.feedback * 100).toFixed(2)}%)`]),
            ...(openIssues === null ? [] : [`Open issues resolution metric: ${openIssues}/100 (normalized weight: ${(normalizedWeights.openIssues * 100).toFixed(2)}%)`]),
            ...(followUpCompletion === null ? [] : [`Follow-up completion: ${followUpCompletion}/100 (normalized weight: ${(normalizedWeights.followUpCompletion * 100).toFixed(2)}%)`]),
          ];

    return {
      score,
      status,
      policyVersion: ACCOUNT_HEALTH_POLICY_VERSION,
      breakdown: {
        engagement,
        feedback,
        openIssues,
        followUpCompletion,
        weights: normalizedWeights,
      },
      evidence,
      missingData,
    };
  }
}
