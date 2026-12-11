import { readJsonBodyLimited } from "#server/lib/read-body";
import { validateSearchKeyword } from "#server/lib/request-guard";
import {
  PAN_HOST_MAP,
  searchSources,
} from "#server/lib/source-search";
import { OpenApiError } from "#server/lib/openapi/errors";
import { defineOpenApiHandler } from "#server/lib/openapi/handler";

const TIME_FILTERS = new Set(["any", "day", "week", "month", "year"]);
const SORT_ORDERS = new Set(["default", "newest", "oldest"]);

interface SearchBody {
  q?: unknown;
  page?: unknown;
  page_size?: unknown;
  pageSize?: unknown;
  time?: unknown;
  pan?: unknown;
  sort?: unknown;
  exact?: unknown;
  type?: unknown;
  with_menu?: unknown;
}

export default defineOpenApiHandler(
  { action: "search", scope: "search:read" },
  async (event) => {
    const body = await readJsonBodyLimited<SearchBody>(event);

    const checked = validateSearchKeyword(body?.q);
    if (!checked.ok) {
      throw new OpenApiError(400, "invalid_input", checked.message);
    }

    const pan = typeof body?.pan === "string" ? body.pan : "all";
    if (!(pan in PAN_HOST_MAP)) {
      throw new OpenApiError(
        400,
        "invalid_input",
        `pan 必须是 ${Object.keys(PAN_HOST_MAP).join(" / ")} 之一`,
      );
    }

    const time = typeof body?.time === "string" ? body.time : "any";
    if (!TIME_FILTERS.has(time)) {
      throw new OpenApiError(
        400,
        "invalid_input",
        "time 必须是 any / day / week / month / year 之一",
      );
    }

    const sort = typeof body?.sort === "string" ? body.sort : "default";
    if (!SORT_ORDERS.has(sort)) {
      throw new OpenApiError(
        400,
        "invalid_input",
        "sort 必须是 default / newest / oldest 之一",
      );
    }

    const pageSizeRaw = body?.page_size ?? body?.pageSize;
    const result = await searchSources(
      {
        q: checked.keyword,
        page: body?.page,
        pageSize: pageSizeRaw,
        time,
        pan,
        sort,
        exact: body?.exact === true ? "true" : "false",
        type: body?.type,
      },
      { maxPageSize: 50 },
    );

    const withMenu = body?.with_menu === true;
    const items = result.data.map((item) => ({
      id: item.id,
      title: item.title,
      pan_type: item.type,
      category: item.cat || "",
      created_at: item.createdAt,
      ...(withMenu ? { menu: item.menu } : {}),
    }));

    return {
      query: checked.keyword,
      items,
      page: result.page,
      page_size: result.pageSize,
      total: result.total,
      total_pages: result.totalPages,
      tokens: result.tokens,
    };
  },
);
