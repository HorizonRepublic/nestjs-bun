import { defineRule } from '@oxlint/plugins';
import type { Context, Rule } from '@oxlint/plugins';

const ticketKey = /\b([A-Z][A-Z0-9]{1,9})-\d+\b/g;

// Standards and identifiers that share the ticket key shape.
const standardPrefixes = new Set(['CVE', 'ECMA', 'ES', 'HTTP', 'ISO', 'RFC', 'SHA', 'TLS', 'UTF']);

const hasTicketKey = (text: string): boolean => {
  for (const match of text.matchAll(ticketKey)) {
    const prefix = match[1] ?? '';

    if (!standardPrefixes.has(prefix)) return true;
  }

  return false;
};

const issueReference = /(^|\s)#\d+\b|\/(issues|pull)\/\d+/;

/** Comments state the reason in words or name code; they never point to tickets, issues or pull requests. */
export const noTrackerReferenceRule: Rule = defineRule({
  meta: {
    type: 'suggestion',
    docs: { description: 'Disallow ticket keys and issue or pull request references in comments.' },
  },
  create: (context: Context) => ({
    'Program:exit': (): void => {
      for (const comment of context.sourceCode.getAllComments()) {
        const hasReference = hasTicketKey(comment.value) || issueReference.test(comment.value);

        if (!hasReference) continue;

        context.report({
          loc: comment.loc,
          message:
            'State the reason in the comment instead of referencing a ticket, issue or pull request.',
        });
      }
    },
  }),
});
