// server/src/agent-brain/conversation/prompts.ts
//
// Verbatim conversation prompt builders ported from a16z AI Town.
//
// Source: github.com/a16z-infra/ai-town — convex/agent/conversation.ts (MIT License).
// Copyright (c) a16z. Licensed under the MIT License. See the upstream LICENSE.
// Only the *prompt design* (verbatim strings + assembly order) is ported here; the
// Convex `queryPromptData` data-loader is replaced by a WorldX `ConversationPromptData`
// shape fed from WorldX's own NPC profile / dialogue state (SA-2 integration surface).
//
// Requirement: WX-BRAIN-REQ-002 (autonomous conversation lifecycle). Spec: spec/014.
// The three prompt strings (start / continue / leave) are reproduced EXACTLY as in
// upstream so the ported "aliveness" is preserved (including the upstream typo
// "leave the question"). Do NOT paraphrase these lines.

/** One line of chat history: who spoke, to whom, and what. */
export interface ConversationMessage {
  /** Author character id. */
  authorId: string;
  /** Author display name. */
  authorName: string;
  /** Recipient display name. */
  recipientName: string;
  /** Spoken text. */
  text: string;
}

/** A related memory description, in decreasing relevance order. */
export interface RelatedMemory {
  description: string;
  /** True if this memory references the OTHER participant (used by start prompt). */
  mentionsOther?: boolean;
}

/**
 * The data the prompt builders need. This is the WorldX replacement for AI Town's
 * Convex `queryPromptData` return value — fed from CharacterProfile / dialogue state.
 */
export interface ConversationPromptData {
  /** The speaking agent. */
  player: { id: string; name: string };
  /** The conversation partner. */
  otherPlayer: { id: string; name: string };
  /** The speaking agent's identity + conversation goals (AI Town agentDescription). */
  agent: { identity: string; plan: string } | null;
  /** The partner's identity (may be null for human/uncharacterised players). */
  otherAgent: { identity: string; plan: string } | null;
  /** When the two last chatted (real Date), or null if never. */
  lastConversation: Date | null;
  /** When the current conversation started (real Date). */
  conversationStarted: Date;
  /** "Now" as a real Date. */
  now: Date;
  /** Related memories in decreasing relevance order. */
  memories: RelatedMemory[];
}

/** A single LLM chat message (role + content). Mirrors WorldX's Message shape. */
export interface PromptMessage {
  role: "system" | "user" | "assistant";
  content: string;
}

/** The assembled prompt: system + user messages + the stop words. */
export interface AssembledPrompt {
  messages: PromptMessage[];
  stop: string[];
  /** The trailing "X to Y:" prefix the model may echo; trimmed off the response. */
  lastPrompt: string;
}

// --- verbatim helper builders (upstream: agentPrompts / previousConversationPrompt /
//     relatedMemoriesPrompt / previousMessages / stopWords / trimContentPrefx) ---

function agentPrompts(
  otherPlayer: { name: string },
  agent: { identity: string; plan: string } | null,
  otherAgent: { identity: string; plan: string } | null,
): string[] {
  const prompt: string[] = [];
  if (agent) {
    prompt.push(`About you: ${agent.identity}`);
    prompt.push(`Your goals for the conversation: ${agent.plan}`);
  }
  if (otherAgent) {
    prompt.push(`About ${otherPlayer.name}: ${otherAgent.identity}`);
  }
  return prompt;
}

function previousConversationPrompt(
  otherPlayer: { name: string },
  lastConversation: Date | null,
  now: Date,
): string[] {
  const prompt: string[] = [];
  if (lastConversation) {
    prompt.push(
      `Last time you chatted with ${
        otherPlayer.name
      } it was ${lastConversation.toLocaleString()}. It's now ${now.toLocaleString()}.`,
    );
  }
  return prompt;
}

function relatedMemoriesPrompt(memories: RelatedMemory[]): string[] {
  const prompt: string[] = [];
  if (memories.length > 0) {
    prompt.push(`Here are some related memories in decreasing relevance order:`);
    for (const memory of memories) {
      prompt.push(" - " + memory.description);
    }
  }
  return prompt;
}

function previousMessages(
  player: { id: string; name: string },
  otherPlayer: { id: string; name: string },
  history: ConversationMessage[],
): PromptMessage[] {
  const llmMessages: PromptMessage[] = [];
  for (const message of history) {
    const author = message.authorId === player.id ? player : otherPlayer;
    const recipient = message.authorId === player.id ? otherPlayer : player;
    llmMessages.push({
      role: "user",
      content: `${author.name} to ${recipient.name}: ${message.text}`,
    });
  }
  return llmMessages;
}

/** These are the words we ask the LLM to stop on. OpenAI only supports 4. */
export function stopWords(otherPlayer: string, player: string): string[] {
  const variants = [`${otherPlayer} to ${player}`];
  return variants.flatMap((stop) => [stop + ":", stop.toLowerCase() + ":"]);
}

/** Strip an echoed "X to Y:" prefix from the model's response. */
export function trimContentPrefix(content: string, prompt: string): string {
  if (content.startsWith(prompt)) {
    return content.slice(prompt.length).trim();
  }
  return content;
}

/**
 * startConversationMessage — the greeting turn. Verbatim from AI Town.
 * Embedding query used upstream for memory search: `${player.name} is talking to ${otherPlayer.name}`.
 */
export function buildStartPrompt(data: ConversationPromptData): AssembledPrompt {
  const { player, otherPlayer, agent, otherAgent, lastConversation, now, memories } = data;
  const memoryWithOtherPlayer = memories.find((m) => m.mentionsOther);
  const prompt: string[] = [
    `You are ${player.name}, and you just started a conversation with ${otherPlayer.name}.`,
  ];
  prompt.push(...agentPrompts(otherPlayer, agent, otherAgent));
  prompt.push(...previousConversationPrompt(otherPlayer, lastConversation, now));
  prompt.push(...relatedMemoriesPrompt(memories));
  if (memoryWithOtherPlayer) {
    prompt.push(
      `Be sure to include some detail or question about a previous conversation in your greeting.`,
    );
  }
  const lastPrompt = `${player.name} to ${otherPlayer.name}:`;
  prompt.push(lastPrompt);

  return {
    messages: [{ role: "system", content: prompt.join("\n") }],
    stop: stopWords(otherPlayer.name, player.name),
    lastPrompt,
  };
}

/**
 * continueConversationMessage — a mid-conversation turn. Verbatim from AI Town.
 * Embedding query used upstream: `What do you think about ${otherPlayer.name}?`.
 */
export function buildContinuePrompt(
  data: ConversationPromptData,
  history: ConversationMessage[],
): AssembledPrompt {
  const { player, otherPlayer, agent, otherAgent, conversationStarted, now, memories } = data;
  const prompt: string[] = [
    `You are ${player.name}, and you're currently in a conversation with ${otherPlayer.name}.`,
    `The conversation started at ${conversationStarted.toLocaleString()}. It's now ${now.toLocaleString()}.`,
  ];
  prompt.push(...agentPrompts(otherPlayer, agent, otherAgent));
  prompt.push(...relatedMemoriesPrompt(memories));
  prompt.push(
    `Below is the current chat history between you and ${otherPlayer.name}.`,
    `DO NOT greet them again. Do NOT use the word "Hey" too often. Your response should be brief and within 200 characters.`,
  );

  const messages: PromptMessage[] = [{ role: "system", content: prompt.join("\n") }];
  messages.push(...previousMessages(player, otherPlayer, history));
  const lastPrompt = `${player.name} to ${otherPlayer.name}:`;
  messages.push({ role: "user", content: lastPrompt });

  return {
    messages,
    stop: stopWords(otherPlayer.name, player.name),
    lastPrompt,
  };
}

/**
 * leaveConversationMessage — the goodbye turn. Verbatim from AI Town (including the
 * upstream typo "leave the question").
 */
export function buildLeavePrompt(
  data: ConversationPromptData,
  history: ConversationMessage[],
): AssembledPrompt {
  const { player, otherPlayer, agent, otherAgent } = data;
  const prompt: string[] = [
    `You are ${player.name}, and you're currently in a conversation with ${otherPlayer.name}.`,
    `You've decided to leave the question and would like to politely tell them you're leaving the conversation.`,
  ];
  prompt.push(...agentPrompts(otherPlayer, agent, otherAgent));
  prompt.push(
    `Below is the current chat history between you and ${otherPlayer.name}.`,
    `How would you like to tell them that you're leaving? Your response should be brief and within 200 characters.`,
  );

  const messages: PromptMessage[] = [{ role: "system", content: prompt.join("\n") }];
  messages.push(...previousMessages(player, otherPlayer, history));
  const lastPrompt = `${player.name} to ${otherPlayer.name}:`;
  messages.push({ role: "user", content: lastPrompt });

  return {
    messages,
    stop: stopWords(otherPlayer.name, player.name),
    lastPrompt,
  };
}
