export const BLOG_CATEGORIES = [
  { code: "BL01", label: "こだわりの仕事道具" },
  { code: "BL02", label: "おすすめスタイル" },
  { code: "BL03", label: "サロンのNEWS" },
  { code: "BL04", label: "おすすめメニュー" },
  { code: "BL05", label: "仕事の出来事" },
  { code: "BL06", label: "プライベート" },
  { code: "BL07", label: "マイペット" },
  { code: "BL08", label: "お気に入りアイテム" },
  { code: "BL09", label: "趣味・マイブーム" },
  { code: "BL10", label: "ビューティー" },
  { code: "BL11", label: "その他" },
];

const DEFAULT_CATEGORY = BLOG_CATEGORIES.at(-1);

function normalizeText(value) {
  return String(value ?? "")
    .trim()
    .replace(/\s+/g, "")
    .toLowerCase();
}

export function resolveBlogCategory(value) {
  const normalized = normalizeText(value);
  if (!normalized) {
    return DEFAULT_CATEGORY;
  }

  const exactMatch = BLOG_CATEGORIES.find((category) => {
    return (
      normalizeText(category.code) === normalized ||
      normalizeText(category.label) === normalized
    );
  });

  if (exactMatch) {
    return exactMatch;
  }

  const partialMatch = BLOG_CATEGORIES.find((category) => {
    const label = normalizeText(category.label);
    return label.includes(normalized) || normalized.includes(label);
  });

  return partialMatch ?? DEFAULT_CATEGORY;
}
