import dotenv from "dotenv";
import OpenAI from "openai";
import { BLOG_CATEGORIES, resolveBlogCategory } from "./categories.js";

dotenv.config({ path: new URL("./.env", import.meta.url), quiet: true });

const AI_DEMO_MODE = process.env.AI_DEMO_MODE === "true";

if (!process.env.OPENAI_API_KEY && !AI_DEMO_MODE) {
  throw new Error("OPENAI_API_KEY is not set. Check server/.env.");
}

const client = process.env.OPENAI_API_KEY
  ? new OpenAI({
      apiKey: process.env.OPENAI_API_KEY,
    })
  : null;

const BLOG_DRAFT_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: [
    "title",
    "body",
    "categoryLabel",
    "suggestedMenu",
    "serviceSummary",
    "inferenceConfidence",
  ],
  properties: {
    title: {
      type: "string",
      description: "Salon Boardに投稿するブログタイトル。25文字以内の自然な日本語。",
    },
    body: {
      type: "string",
      description:
        "Salon Boardに投稿するブログ本文。写真の内容が伝わる自然な日本語。改行を含めてよい。",
    },
    categoryLabel: {
      type: "string",
      enum: BLOG_CATEGORIES.map((category) => category.label),
      description: "最も合うカテゴリ名を1つ選ぶ。",
    },
    suggestedMenu: {
      type: "string",
      description:
        "写真とメモから自然に推定できるメニュー名。断定しづらい場合は空文字。",
    },
    serviceSummary: {
      type: "string",
      description:
        "施術内容の見立てをやわらかく一文で説明する。断定しすぎず、分からない場合は広めの表現にする。",
    },
    inferenceConfidence: {
      type: "string",
      enum: ["high", "medium", "low"],
      description:
        "メニューや施術内容の推定にどれくらい自信があるか。無理な推定は避ける。",
    },
  },
};

function clampText(value, maxLength) {
  return String(value ?? "").trim().slice(0, maxLength);
}

function normalizeDraftPayload(payload) {
  const category = resolveBlogCategory(payload.categoryLabel);

  return {
    title: clampText(payload.title, 25),
    body: String(payload.body ?? "").trim().replace(/\n{3,}/g, "\n\n"),
    categoryCode: category.code,
    categoryLabel: category.label,
    suggestedMenu: clampText(payload.suggestedMenu, 40),
    serviceSummary: clampText(payload.serviceSummary, 120),
    inferenceConfidence: payload.inferenceConfidence || "low",
  };
}

function pickDemoCategory(notes) {
  const normalized = String(notes ?? "").toLowerCase();

  if (
    /(カット|カラー|パーマ|縮毛|ストレート|トリートメント|髪質改善|ヘアセット|スタイル|ボブ|レイヤー)/.test(
      normalized,
    )
  ) {
    return resolveBlogCategory("おすすめスタイル");
  }

  if (/(メニュー|施術|ヘアケア|ケア|カラーケア|頭皮)/.test(normalized)) {
    return resolveBlogCategory("おすすめメニュー");
  }

  if (/(お知らせ|news|キャンペーン|新商品|新メニュー)/.test(normalized)) {
    return resolveBlogCategory("サロンのNEWS");
  }

  return resolveBlogCategory("その他");
}

function pickSuggestedMenu(notes) {
  const normalized = String(notes ?? "").toLowerCase();
  const menuPatterns = [
    "髪質改善トリートメント",
    "トリートメント",
    "透明感カラー",
    "艶カラー",
    "カラー",
    "カット",
    "ボブカット",
    "レイヤーカット",
    "縮毛矯正",
    "ストレート",
    "ヘッドスパ",
    "ヘアセット",
  ];

  return menuPatterns.find((menu) => normalized.includes(menu.toLowerCase())) || "";
}

function buildDemoTitle(notes, imagesCount) {
  const cleanedNotes = String(notes ?? "").replace(/\s+/g, " ").trim();

  if (cleanedNotes) {
    return clampText(cleanedNotes, 25) || "スタイルのご紹介";
  }

  if (imagesCount >= 2) {
    return "本日のスタイル紹介";
  }

  return "おすすめスタイルのご紹介";
}

function buildDemoBody({ title, notes, suggestedMenu, imagesCount }) {
  const detailLine = notes.trim()
    ? `今回は「${notes.trim()}」をイメージしながら、やわらかい雰囲気と扱いやすさの両方が伝わるように仕上げました。`
    : "今回はサロンでの仕上がりが伝わるように、質感や雰囲気がイメージしやすいスタイルとしてご紹介しています。";
  const menuLine = suggestedMenu
    ? `メニューとしては${suggestedMenu}のような内容をイメージしやすい仕上がりですが、髪質やご希望に合わせてご提案は調整できます。`
    : "メニューや施術内容はお悩みやご希望に合わせてご提案できますので、気になる方はお気軽にご相談ください。";
  const photoLine =
    imagesCount > 1
      ? `今回は${imagesCount}枚のお写真から、スタイルの変化や質感の雰囲気も伝わる形でまとめています。`
      : "お写真から伝わるツヤ感やまとまりも、今回のポイントのひとつです。";

  return [
    `${title}。`,
    "",
    detailLine,
    photoLine,
    menuLine,
    "季節や気分に合わせて少し雰囲気を変えたい時にもおすすめです。",
    "ご来店の際は、なりたいイメージをぜひ気軽にご相談ください。",
  ].join("\n");
}

function createDemoDraft({ notes = "", images = [] } = {}) {
  const category = pickDemoCategory(notes);
  const suggestedMenu = clampText(pickSuggestedMenu(notes), 40);
  const title = buildDemoTitle(notes, images.length);

  return {
    ...normalizeDraftPayload({
      title,
      body: buildDemoBody({
        title,
        notes,
        suggestedMenu,
        imagesCount: images.length,
      }),
      categoryLabel: category.label,
      suggestedMenu,
      serviceSummary: suggestedMenu
        ? `${suggestedMenu}をイメージしやすい、やわらかい印象のスタイルです。`
        : "写真から自然に読み取れる範囲で、質感や雰囲気が伝わるスタイルです。",
      inferenceConfidence: suggestedMenu ? "medium" : "low",
    }),
    generationMode: "demo",
  };
}

export async function generateBlog(theme) {
  if (AI_DEMO_MODE) {
    return [
      `「${theme}」をテーマにしたデモ用ブログです。`,
      "",
      "季節感や雰囲気が伝わるように、やわらかい印象の文章でまとめています。",
      "実際の運用では、ここが OpenAI で生成された本文に置き換わります。",
    ].join("\n");
  }

  const response = await client.responses.create({
    model: "gpt-4o-mini",
    input: `「${theme}」をテーマに、美容室ブログ本文を日本語で作成してください。`,
  });

  return response.output_text.trim();
}

export async function generateBlogDraft({ notes = "", images = [] } = {}) {
  if (!notes.trim() && images.length === 0) {
    throw new Error("At least one image or a short note is required.");
  }

  if (AI_DEMO_MODE) {
    return createDemoDraft({ notes, images });
  }

  const response = await client.responses.create({
    model: "gpt-4o-mini",
    text: {
      format: {
        type: "json_schema",
        name: "salon_blog_draft",
        strict: true,
        schema: BLOG_DRAFT_SCHEMA,
      },
    },
    input: [
      {
        role: "system",
        content: [
          {
            type: "input_text",
            text:
              "あなたは美容室のブログ編集アシスタントです。アップロードされた写真とメモをもとに、" +
              "お客様向けの自然なブログタイトルと本文を日本語で作ってください。誇張や断定は避け、" +
              "サロンの雰囲気や施術の魅力が伝わる文章にしてください。本文は400文字前後で、読みやすい改行を入れてください。" +
              "メニュー名や施術内容の推定は、写真から自然に読み取れる範囲だけにしてください。" +
              "自信が低い時は具体名を作らず、広めで違和感のない表現にしてください。",
          },
        ],
      },
      {
        role: "user",
        content: [
          {
            type: "input_text",
            text:
              `スタッフメモ:\n${notes.trim() || "なし"}\n\n` +
              `カテゴリは次の中から1つだけ選んでください:\n${BLOG_CATEGORIES.map((category) => category.label).join(" / ")}`,
          },
          ...images.map((image) => ({
            type: "input_image",
            image_url: image.dataUrl,
            detail: "auto",
          })),
        ],
      },
    ],
  });

  if (!response.output_text) {
    throw new Error("The AI did not return a draft.");
  }

  const parsed = JSON.parse(response.output_text);
  return {
    ...normalizeDraftPayload(parsed),
    generationMode: "live",
  };
}
