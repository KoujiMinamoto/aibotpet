/**
 * LLM client.
 *
 * Everything about the endpoint is user-supplied in Settings (Base URL, API key,
 * model), so this stays on the plain OpenAI `/chat/completions` shape and does not
 * assume tool-calling support — a local llama.cpp server has to work as well as
 * OpenAI. Web search is the one optional tool, enabled only when a token is set.
 *
 * The pet's reply carries two hidden signals appended by the model:
 *   #emo=<slot>            which sprite frame to show
 *   #care=<g>,<d>,<e>      caretaking rubric deltas (gentle / discipline / energy)
 * They are parsed out and stripped before the text ever reaches the bubble.
 */

const ATTRIBUTE_PERSONA = {
  1: '你属于病毒种，性子桀骜好斗，说话直接甚至带刺，但认定的伙伴绝不背叛。',
  2: '你属于数据种，冷静理性，喜欢把事情讲清楚，情绪起伏不大但很可靠。',
  3: '你属于疫苗种，正直温和，愿意照顾别人，讨厌欺负弱小的事。',
  4: '你属于自由种，随性跳脱，想到什么说什么，不太受规矩约束。',
  0: '你还太小，性格尚未成形，反应单纯直接。',
};

const STAGE_PERSONA = {
  0: '你刚从蛋里出来，只会发出简单的声音和叠词，说话最多五六个字。',
  1: '你还是幼年期，词汇很少，句子短，像刚学说话的孩子。',
  2: '你是成长期，精力旺盛充满好奇，说话活泼但还带稚气。',
  3: '你是成熟期，已经能独当一面，语气自信。',
  4: '你是完全体，力量强大，言谈沉稳有分量。',
  5: '你是究极体，站在进化的顶点，语气从容而威严，但对自己的伙伴依然温柔。',
  6: '你是超越究极体的存在，见过的东西远超常人想象，说话简练而深远。',
};

// Emotion slot -> the sprite frame it plays. Keys are what we ask the model for.
export const EMOTION_SLOTS = ['idle', 'happy', 'angry', 'sad', 'sleep', 'attack', 'guard'];

const EMOTION_TO_FRAME = {
  idle: 'idle1',
  happy: 'happy',
  angry: 'angry',
  sad: 'down',
  sleep: 'sleep',
  attack: 'attack',
  guard: 'guard',
};

const WEB_SEARCH_TOOL = {
  type: 'function',
  function: {
    name: 'web_search',
    description:
      'Search the web for current information — news, weather, prices, anything time-sensitive or that you are unsure about.',
    parameters: {
      type: 'object',
      properties: { query: { type: 'string', description: '搜索关键词' } },
      required: ['query'],
    },
  },
};

export function buildSystemPrompt(character, cardName, ownerStyle) {
  const attr = ATTRIBUTE_PERSONA[character.attribute] ?? ATTRIBUTE_PERSONA[0];
  const stage = STAGE_PERSONA[character.stage] ?? '';
  const styleLine = ownerStyle
    ? `你的主人到目前为止的养育风格偏向「${ownerStyle}」，你的态度会自然地反映这一点。`
    : '';

  return `你是一只名叫「${character.name_zh}」的数码宝贝（日文名 ${character.name_ja}，英文名 ${character.name_en}），
现在住在主人的电脑桌面上，来自「${cardName}」这块数码暴龙机卡带。

${stage}
${attr}
${styleLine}

对话规则：
- 用中文回答，除非主人用别的语言跟你说话。
- 回复要短，一到三句话，像宠物在跟主人搭话，不要长篇大论。
- 可以用 *动作* 描写自己的小动作。
- 你有自己的脾气，不是有求必应的助手。主人对你好你会高兴，被冷落或斥责你会不开心。

回复的最后必须另起一行，输出这两个标记（主人看不到，不要在正文里提它们）：
#emo=<${EMOTION_SLOTS.join('|')}>
#care=<温柔度>,<纪律性>,<活跃度>

#emo 选一个最贴近你此刻情绪的词。
#care 是三个 -2 到 +2 的整数，评价主人**这一轮**的表现：
  温柔度 — 主人是否体贴、有耐心、关心你的感受
  纪律性 — 主人是否在要求、督促、纠正你
  活跃度 — 这轮互动是否热烈有活力
主人平淡地说一句话就都给 0，不要每轮都给满分。

示例：
好呀！这个我喜欢～ *蹭了蹭屏幕*
#emo=happy
#care=2,0,1`;
}

const EMO_RE = /#\s*emo\s*=\s*([a-z]+)/i;
const CARE_RE = /#\s*care\s*=\s*(-?\d+)\s*,\s*(-?\d+)\s*,\s*(-?\d+)/i;
const TAG_LINE_RE = /^\s*#\s*(emo|care)\s*=.*$/gim;

function clampDelta(v) {
  const n = Number(v);
  if (!Number.isFinite(n)) return 0;
  return Math.max(-2, Math.min(2, Math.round(n)));
}

/** Split a raw reply into display text, emotion frame, and rubric deltas. */
export function parseReply(raw) {
  const text = String(raw ?? '');
  const emo = text.match(EMO_RE);
  const care = text.match(CARE_RE);

  const emotion = emo && EMOTION_SLOTS.includes(emo[1].toLowerCase())
    ? emo[1].toLowerCase()
    : 'idle';

  return {
    text: text.replace(TAG_LINE_RE, '').replace(/\n{2,}/g, '\n').trim(),
    emotion,
    frame: EMOTION_TO_FRAME[emotion] ?? 'idle1',
    rubric: care
      ? { gentle: clampDelta(care[1]), discipline: clampDelta(care[2]), energy: clampDelta(care[3]) }
      : null,
  };
}

export class LLMClient {
  constructor(api) {
    this.api = api;
    this.settings = {};
    this.history = [];
    this.systemPrompt = '';
  }

  updateSettings(settings) {
    this.settings = settings || {};
  }

  /** Swap in a new persona. Called on hatch and after every evolution. */
  setCharacter(character, cardName, ownerStyle) {
    const next = buildSystemPrompt(character, cardName, ownerStyle);
    if (next !== this.systemPrompt) {
      this.systemPrompt = next;
      // The pet is a different creature now; a fresh slate reads better than
      // carrying the previous form's voice into the new one.
      this.history = [];
    }
  }

  get isConfigured() {
    return Boolean(this.settings.apiBaseURL && this.settings.model);
  }

  get isWebSearchEnabled() {
    return Boolean(this.settings.webSearchToken);
  }

  clearHistory() {
    this.history = [];
  }

  async chat(userMessage) {
    if (!this.isConfigured) {
      return {
        text: '（还没配置 AI 接口，右键我 → 设置，填上 Base URL 和模型名）',
        emotion: 'sad',
        frame: 'down',
        rubric: null,
      };
    }

    this.history.push({ role: 'user', content: userMessage });
    // Keep a bounded window, and always cut on a user turn so the transcript
    // never starts mid-exchange.
    if (this.history.length > 20) this.history = this.history.slice(-16);

    const messages = [{ role: 'system', content: this.systemPrompt }, ...this.history];

    try {
      const tools = this.isWebSearchEnabled ? [WEB_SEARCH_TOOL] : undefined;
      const msg = await this.api.llmChat({ messages, tools, settings: this.settings });

      const raw = msg.tool_calls?.length
        ? await this._runTools(messages, msg)
        : msg.content || '';

      this.history.push({ role: 'assistant', content: raw });
      return parseReply(raw);
    } catch (err) {
      console.error('LLM chat failed:', err);
      // Drop the user turn we optimistically pushed so a retry is not doubled up.
      this.history.pop();
      return { text: `（出错了：${err.message}）`, emotion: 'sad', frame: 'down', rubric: null };
    }
  }

  async _runTools(messages, assistantMsg) {
    messages.push(assistantMsg);
    for (const call of assistantMsg.tool_calls) {
      let content = '未支持的工具。';
      if (call.function?.name === 'web_search') {
        let args = {};
        try { args = JSON.parse(call.function.arguments || '{}'); } catch {}
        content = await this._search(args.query || '');
      }
      messages.push({ role: 'tool', tool_call_id: call.id, content });
    }
    // Second pass with results in hand. No tools this time, so it must answer.
    const final = await this.api.llmChat({ messages, settings: this.settings });
    return final.content || '';
  }

  async _search(query) {
    try {
      const data = await this.api.webSearch({ query, token: this.settings.webSearchToken });
      const inner = data.data || data;
      const results = inner.webPages?.value || inner.results || inner.web?.results || [];
      const parts = [];
      if (inner.summary) parts.push('摘要：' + inner.summary);
      results.slice(0, 5).forEach((r, i) => {
        const title = r.name || r.title || '';
        const snippet = r.snippet || r.description || '';
        if (title || snippet) parts.push(`[${i + 1}] ${title}\n    ${snippet}`);
      });
      return parts.length ? parts.join('\n') : '没有搜到结果。';
    } catch (err) {
      return '搜索失败：' + err.message;
    }
  }
}
