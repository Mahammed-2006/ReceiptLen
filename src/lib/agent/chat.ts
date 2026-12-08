import Anthropic from '@anthropic-ai/sdk';
import { eq, ne } from 'drizzle-orm';
import { db, workspaces, members, receipts, flags } from '@/db';
import { formatMinor } from '@/lib/money';
import { isMockMode, MODEL_NAME } from './extractor';
import {
  toolBuildReport,
  toolSetSplit,
  toolUpdateReceiptField,
  toolValidateReceipt,
  toolFindDuplicates,
  toolCategorize,
  toolAskUser,
} from './tools';

export const MAX_AGENT_STEPS = 8;

export interface ChatStepTrace {
  toolName: string;
  input: unknown;
  output: unknown;
}

export interface ChatResponse {
  reply: string;
  stepsUsed: number;
  traces: ChatStepTrace[];
  pendingQuestion?: {
    question: string;
    options?: string[];
  };
}

const ANTHROPIC_TOOLS: Anthropic.Messages.Tool[] = [
  {
    name: 'build_report',
    description:
      'Build the workspace expense report with totals by person, category, day, and minimal-transactions settlement.',
    input_schema: {
      type: 'object',
      properties: {
        workspaceId: { type: 'string' },
      },
      required: ['workspaceId'],
    },
  },
  {
    name: 'set_split',
    description:
      'Set receipt-level or line-item-level split across workspace members using integer math.',
    input_schema: {
      type: 'object',
      properties: {
        receiptId: { type: 'string' },
        mode: {
          type: 'string',
          enum: ['equal', 'percentage', 'shares', 'exact', 'only_these_people'],
        },
        paidByMemberId: { type: 'string' },
        participants: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              memberId: { type: 'string' },
              value: { type: 'number' },
            },
            required: ['memberId'],
          },
        },
        lineItemId: { type: 'string' },
      },
      required: ['receiptId', 'mode', 'paidByMemberId', 'participants'],
    },
  },
  {
    name: 'update_receipt_field',
    description: 'Update a receipt field and log the edit with a reason.',
    input_schema: {
      type: 'object',
      properties: {
        receiptId: { type: 'string' },
        field: {
          type: 'string',
          enum: [
            'merchant',
            'date',
            'currency',
            'payment_method',
            'subtotal_minor',
            'tax_minor',
            'tip_minor',
            'total_minor',
            'category',
            'category_reason',
            'paid_by_member_id',
            'notes',
            'status',
          ],
        },
        newValue: { type: ['string', 'number', 'null'] },
        reason: { type: 'string' },
      },
      required: ['receiptId', 'field', 'newValue', 'reason'],
    },
  },
  {
    name: 'validate_receipt',
    description: 'Re-run arithmetic, confidence, date, FX, and refund validation on a receipt.',
    input_schema: {
      type: 'object',
      properties: {
        receiptId: { type: 'string' },
      },
      required: ['receiptId'],
    },
  },
  {
    name: 'find_duplicates',
    description: 'Check if a receipt is a duplicate of another receipt in the workspace.',
    input_schema: {
      type: 'object',
      properties: {
        receiptId: { type: 'string' },
      },
      required: ['receiptId'],
    },
  },
  {
    name: 'categorize',
    description: 'Set the category and one-line reason for a receipt.',
    input_schema: {
      type: 'object',
      properties: {
        receiptId: { type: 'string' },
        category: {
          type: 'string',
          enum: [
            'Food',
            'Transport',
            'Lodging',
            'Groceries',
            'Fuel',
            'Entertainment',
            'Utilities',
            'Other',
          ],
        },
        reason: { type: 'string' },
      },
      required: ['receiptId', 'category', 'reason'],
    },
  },
  {
    name: 'ask_user',
    description:
      'Ask the user a clarifying question when ambiguity affects who owes what (e.g., duplicate merge, payer, split).',
    input_schema: {
      type: 'object',
      properties: {
        question: { type: 'string' },
        options: { type: 'array', items: { type: 'string' } },
        receiptId: { type: 'string' },
      },
      required: ['question'],
    },
  },
];

async function runMockChat(
  workspaceId: string,
  message: string
): Promise<ChatResponse> {
  const traces: ChatStepTrace[] = [];
  const lower = message.toLowerCase();

  const wsMembers = db
    .select()
    .from(members)
    .where(eq(members.workspaceId, workspaceId))
    .all();
  const wsReceipts = db
    .select()
    .from(receipts)
    .where(eq(receipts.workspaceId, workspaceId))
    .all()
    .filter((r) => r.status !== 'merged');

  // Helper to match a receipt mentioned in the prompt
  const matchedReceipt =
    wsReceipts.find((r) => {
      const m = (r.merchant ?? '').toLowerCase();
      const cat = (r.category ?? '').toLowerCase();
      return (
        (m && lower.includes(m)) ||
        (m.includes('hotel') && lower.includes('hotel')) ||
        (m.includes('uber') && lower.includes('uber')) ||
        (m.includes('shell') && lower.includes('shell')) ||
        (m.includes('bistro') && lower.includes('bistro')) ||
        (cat && lower.includes(cat))
      );
    }) ?? wsReceipts[0];

  // 1. "Why was ... flagged?"
  if (lower.includes('flag') || lower.includes('why')) {
    if (!matchedReceipt) {
      return {
        reply: 'There are no receipts in this workspace yet.',
        stepsUsed: 0,
        traces,
      };
    }
    const rFlags = db
      .select()
      .from(flags)
      .where(eq(flags.receiptId, matchedReceipt.id))
      .all();
    const valOutput = await toolValidateReceipt({ receiptId: matchedReceipt.id });
    traces.push({
      toolName: 'validate_receipt',
      input: { receiptId: matchedReceipt.id },
      output: valOutput,
    });

    if (rFlags.length === 0 && valOutput.flagsToRaise.length === 0) {
      return {
        reply: `**${matchedReceipt.merchant ?? 'Receipt'}** (${formatMinor(matchedReceipt.totalMinor ?? 0, matchedReceipt.currency ?? 'USD')}) currently has no active flags.`,
        stepsUsed: 1,
        traces,
      };
    }

    const reasons = rFlags.map((f, i) => `(${i + 1}) ${f.message}`).join(' ');
    return {
      reply: `I flagged **${matchedReceipt.merchant ?? 'Receipt'}** (${formatMinor(matchedReceipt.totalMinor ?? 0, matchedReceipt.currency ?? 'USD')} on ${matchedReceipt.date ?? 'unknown date'}): ${reasons}`,
      stepsUsed: 1,
      traces,
    };
  }

  // 2. "Split <receipt> between/only <members>"
  if (lower.includes('split')) {
    if (!matchedReceipt) {
      return {
        reply: 'No matching receipt found to split.',
        stepsUsed: 0,
        traces,
      };
    }
    const mentionedMembers = wsMembers.filter((m) =>
      lower.includes(m.name.toLowerCase())
    );
    const participants =
      mentionedMembers.length > 0 ? mentionedMembers : wsMembers;

    if (participants.length === 0) {
      const q = await toolAskUser(workspaceId, {
        question: 'Which workspace members should share this receipt?',
        receiptId: matchedReceipt.id,
      });
      traces.push({ toolName: 'ask_user', input: { receiptId: matchedReceipt.id }, output: q });
      return {
        reply: q.question,
        stepsUsed: 1,
        traces,
        pendingQuestion: { question: q.question },
      };
    }

    const mode =
      mentionedMembers.length > 0 && mentionedMembers.length < wsMembers.length
        ? 'only_these_people'
        : 'equal';
    const paidBy = matchedReceipt.paidByMemberId ?? wsMembers[0].id;
    const splitInput = {
      receiptId: matchedReceipt.id,
      mode: mode as 'equal' | 'only_these_people',
      paidByMemberId: paidBy,
      participants: participants.map((m) => ({ memberId: m.id })),
    };
    const splitOutput = await toolSetSplit(splitInput);
    traces.push({ toolName: 'set_split', input: splitInput, output: splitOutput });

    const ws = db
      .select()
      .from(workspaces)
      .where(eq(workspaces.id, workspaceId))
      .get();
    const baseCur = ws?.baseCurrency ?? 'USD';
    const breakdown = splitOutput.allocations
      .map((a) => {
        const name = wsMembers.find((m) => m.id === a.memberId)?.name ?? a.memberId;
        return `**${name}** (${formatMinor(a.amountMinor, baseCur)})`;
      })
      .join(', ');

    return {
      reply: `Updated **${matchedReceipt.merchant ?? 'Receipt'}** (${formatMinor(splitOutput.totalAllocatedMinor, baseCur)}) to split (${mode.replace(/_/g, ' ')}) between ${breakdown}.`,
      stepsUsed: 1,
      traces,
    };
  }

  // 3. "<Member> paid for <receipt>"
  if (lower.includes('paid')) {
    const payer = wsMembers.find((m) => lower.includes(m.name.toLowerCase()));
    if (payer && matchedReceipt) {
      const updInput = {
        receiptId: matchedReceipt.id,
        field: 'paid_by_member_id' as const,
        newValue: payer.id,
        reason: `Updated payer via chat: "${message}"`,
        actor: 'agent',
      };
      const updOutput = await toolUpdateReceiptField(updInput);
      traces.push({
        toolName: 'update_receipt_field',
        input: updInput,
        output: updOutput,
      });
      return {
        reply: `Updated **${matchedReceipt.merchant ?? 'Receipt'}** so **${payer.name}** is recorded as the payer.`,
        stepsUsed: 1,
        traces,
      };
    }
  }

  // 4. Default: build report & summarize who owes whom
  const report = await toolBuildReport({ workspaceId });
  traces.push({
    toolName: 'build_report',
    input: { workspaceId },
    output: report,
  });

  const transfersText =
    report.settlements.length > 0
      ? report.settlements
          .map(
            (s) =>
              `**${s.fromName}** owes **${s.toName}** ${formatMinor(s.amountMinor, report.baseCurrency)}`
          )
          .join('; ')
      : 'Everyone is settled up!';

  return {
    reply: `Workspace **${report.workspaceName}** has ${report.receiptCount} active receipts totaling **${formatMinor(report.totalMinor, report.baseCurrency)}**. Settlement: ${transfersText}`,
    stepsUsed: 1,
    traces,
  };
}

export async function runChatAgent(
  workspaceId: string,
  message: string
): Promise<ChatResponse> {
  if (isMockMode()) {
    return runMockChat(workspaceId, message);
  }

  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey) {
    throw new Error('ANTHROPIC_API_KEY is missing.');
  }

  const ws = db
    .select()
    .from(workspaces)
    .where(eq(workspaces.id, workspaceId))
    .get();
  const wsMembers = db
    .select()
    .from(members)
    .where(eq(members.workspaceId, workspaceId))
    .all();
  const wsReceipts = db
    .select()
    .from(receipts)
    .where(eq(receipts.workspaceId, workspaceId))
    .all()
    .filter((r) => r.status !== 'merged')
    .map((r) => ({
      id: r.id,
      merchant: r.merchant,
      date: r.date,
      currency: r.currency,
      totalMinor: r.totalMinor,
      totalBaseMinor: r.totalBaseMinor,
      paidByMemberId: r.paidByMemberId,
      category: r.category,
      status: r.status,
    }));

  const client = new Anthropic({ apiKey });
  const systemPrompt = `You are the ReceiptLens AI Agent for workspace "${ws?.name ?? workspaceId}" (base currency: ${ws?.baseCurrency ?? 'USD'}).
Members: ${JSON.stringify(wsMembers.map((m) => ({ id: m.id, name: m.name })))}
Receipts: ${JSON.stringify(wsReceipts)}
Rules:
- Use the provided tools for all DB reads/writes. Never fabricate numbers.
- You have at most ${MAX_AGENT_STEPS} tool steps.
- Be concise, cite formatted amounts, and explain any flags clearly.`;

  const messages: Anthropic.Messages.MessageParam[] = [
    { role: 'user', content: message },
  ];
  const traces: ChatStepTrace[] = [];
  let pendingQuestion: ChatResponse['pendingQuestion'];

  for (let step = 0; step < MAX_AGENT_STEPS; step++) {
    const response = await client.messages.create({
      model: MODEL_NAME,
      max_tokens: 1024,
      system: systemPrompt,
      tools: ANTHROPIC_TOOLS,
      messages,
    });

    if (response.stop_reason !== 'tool_use') {
      const text = response.content
        .filter((b): b is Anthropic.Messages.TextBlock => b.type === 'text')
        .map((b) => b.text)
        .join('\n');
      return {
        reply: text || 'Done.',
        stepsUsed: traces.length,
        traces,
        pendingQuestion,
      };
    }

    messages.push({ role: 'assistant', content: response.content });
    const toolResults: Anthropic.Messages.ToolResultBlockParam[] = [];

    for (const block of response.content) {
      if (block.type !== 'tool_use') continue;
      let output: unknown;
      try {
        switch (block.name) {
          case 'build_report':
            output = await toolBuildReport(block.input);
            break;
          case 'set_split':
            output = await toolSetSplit(block.input);
            break;
          case 'update_receipt_field':
            output = await toolUpdateReceiptField(block.input);
            break;
          case 'validate_receipt':
            output = await toolValidateReceipt(block.input);
            break;
          case 'find_duplicates':
            output = await toolFindDuplicates(block.input);
            break;
          case 'categorize':
            output = await toolCategorize(block.input);
            break;
          case 'ask_user': {
            const q = await toolAskUser(workspaceId, block.input);
            pendingQuestion = { question: q.question, options: q.options };
            output = q;
            break;
          }
          default:
            output = { error: `Unknown tool: ${block.name}` };
        }
      } catch (err) {
        output = { error: err instanceof Error ? err.message : String(err) };
      }

      traces.push({ toolName: block.name, input: block.input, output });
      toolResults.push({
        type: 'tool_result',
        tool_use_id: block.id,
        content: JSON.stringify(output),
      });
    }

    messages.push({ role: 'user', content: toolResults });
  }

  return {
    reply: 'Reached maximum tool step limit (8). Please review the updated workspace state.',
    stepsUsed: MAX_AGENT_STEPS,
    traces,
    pendingQuestion,
  };
}
