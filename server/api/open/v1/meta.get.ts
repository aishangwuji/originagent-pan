import { prisma } from "#server/lib/prisma";
import { getConfigValue } from "#server/lib/configCache";
import { PAN_HOST_MAP } from "#server/lib/source-search";
import { defineOpenApiHandler } from "#server/lib/openapi/handler";

const PAN_LABELS: Record<string, string> = {
  quark: "夸克网盘",
  baidu: "百度网盘",
  xunlei: "迅雷云盘",
  uc: "UC 网盘",
  ali: "阿里云盘",
  guangya: "光鸭云盘",
  139: "移动云盘",
};

interface HotWord {
  word: string;
  weight: number;
}

function parseHotwords(raw: string): HotWord[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (item): item is HotWord =>
        !!item &&
        typeof item === "object" &&
        typeof (item as HotWord).word === "string",
    );
  } catch {
    return [];
  }
}

export default defineOpenApiHandler(
  { action: "meta", scope: "meta:read" },
  async () => {
    const [hotwordsRaw, categories] = await Promise.all([
      getConfigValue("hotwords"),
      prisma.category.findMany({
        where: { isShow: true },
        select: { id: true, name: true, image: true },
        orderBy: [{ sort: "asc" }, { id: "asc" }],
      }),
    ]);

    return {
      pans: Object.keys(PAN_HOST_MAP)
        .filter((key) => key !== "all")
        .map((key) => ({
          value: key,
          label: PAN_LABELS[key] || key,
        })),
      categories,
      hotwords: parseHotwords(hotwordsRaw),
    };
  },
);
