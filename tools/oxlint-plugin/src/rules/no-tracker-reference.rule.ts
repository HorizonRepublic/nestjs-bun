import { defineRule } from '@oxlint/plugins';
import type { Context, Rule } from '@oxlint/plugins';

/**
 * Comments state the reason in words or name code; they never point to tickets, issues or pull requests.
 * A full link to an issue of another project may stay: the code waits for its fix.
 */
export abstract class NoTrackerReferenceRule {
  private static readonly ticketKey = /\b([A-Z][A-Z0-9]{1,9})-\d+\b/g;
  private static readonly issueReference = /(^|[\s(])#\d+\b|\/(issues|pull)\/\d+/;

  private static readonly upstreamIssue =
    /^https:\/\/github\.com\/(?!HorizonRepublic\/)[\w.-]+\/[\w.-]+\/issues\/\d+[.,;:)]*$/i;

  // Standards and identifiers that share the ticket key shape
  private static readonly standardPrefixes = new Set([
    'CVE',
    'ECMA',
    'ES',
    'HTTP',
    'ISO',
    'RFC',
    'SHA',
    'TLS',
    'UTF',
  ]);

  public static readonly rule: Rule = defineRule({
    meta: {
      type: 'suggestion',
      docs: {
        description: 'Disallow ticket keys and issue or pull request references in comments.',
      },
    },
    create: (context: Context) => ({
      'Program:exit': (): void => {
        for (const comment of context.sourceCode.getAllComments()) {
          const hasReference = NoTrackerReferenceRule.hasReference(comment.value);

          if (!hasReference) continue;

          context.report({
            loc: comment.loc,
            message:
              'State the reason in the comment instead of referencing a ticket, issue or pull request; only a full link to an issue of another project may stay.',
          });
        }
      },
    }),
  });

  private static hasReference(comment: string): boolean {
    const words = comment.split(/\s+/);
    const text = words.filter((word) => !NoTrackerReferenceRule.upstreamIssue.test(word)).join(' ');

    return (
      NoTrackerReferenceRule.hasTicketKey(text) || NoTrackerReferenceRule.issueReference.test(text)
    );
  }

  private static hasTicketKey(text: string): boolean {
    for (const match of text.matchAll(NoTrackerReferenceRule.ticketKey)) {
      const prefix = match[1] ?? '';

      if (!NoTrackerReferenceRule.standardPrefixes.has(prefix)) return true;
    }

    return false;
  }
}
