import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiFetch } from '@/lib/api';
import { queryKeys } from '../query-keys';

export interface TaxRuleSet {
  id: string;
  code: string;
  name: string;
  effectiveFrom: string;
  effectiveTo: string | null;
  ppnRateBp: number;
  ppnDppFactorNum: number;
  ppnDppFactorDen: number;
  pphRatesBp: {
    SMALL_SBU: number;
    OTHER_SBU: number;
    NO_SBU: number;
    INTEGRATED_SBU: number;
  };
  notes: string | null;
  sourceUrl: string | null;
}

export interface SaveTaxRuleSetInput {
  ruleSetId: string | null;
  code?: string;
  body: {
    name: string;
    effectiveFrom: string;
    effectiveTo: string | null;
    ppnRateBp: number;
    ppnDppFactorNum: number;
    ppnDppFactorDen: number;
    pphRatesBp: {
      SMALL_SBU: number;
      OTHER_SBU: number;
      NO_SBU: number;
      INTEGRATED_SBU: number;
    };
    notes: string;
    sourceUrl?: string;
  };
}

export function useTaxRuleSets(options?: { enabled?: boolean }) {
  return useQuery({
    queryKey: queryKeys.taxRuleSets.list(),
    queryFn: () => apiFetch<TaxRuleSet[]>('/api/v1/tax-rule-sets'),
    enabled: options?.enabled ?? true,
    retry: false,
  });
}

export function useSaveTaxRuleSet(options?: {
  onSuccess?: (saved: TaxRuleSet) => void | Promise<void>;
  onError?: (error: Error) => void | Promise<void>;
}) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: SaveTaxRuleSetInput) =>
      input.ruleSetId === null
        ? apiFetch<TaxRuleSet>('/api/v1/tax-rule-sets', {
            method: 'POST',
            body: { ...input.body, code: input.code },
          })
        : apiFetch<TaxRuleSet>(`/api/v1/tax-rule-sets/${input.ruleSetId}`, {
            method: 'PATCH',
            body: input.body,
          }),
    onSuccess: async (saved) => {
      await options?.onSuccess?.(saved);
      await queryClient.invalidateQueries({ queryKey: queryKeys.taxRuleSets.list() });
    },
    onError: async (error) => {
      await options?.onError?.(error);
    },
  });
}
