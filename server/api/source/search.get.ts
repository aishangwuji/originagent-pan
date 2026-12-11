import { searchSources } from "#server/lib/source-search";

export { PAN_HOST_MAP } from "#server/lib/source-search";
export type {
  SearchSourcesResult,
  SortOrder,
  TimeFilter,
} from "#server/lib/source-search";

export default defineCachedEventHandler(
  (event) => searchSources(getQuery(event)),
  {
    name: "api-source-search",
    maxAge: 30 * 60,
    staleMaxAge: 120 * 60,
    swr: true,
    getKey: (event) => {
      const query = getQuery(event);
      return [
        query.q,
        query.page,
        query.pageSize,
        query.time,
        query.pan,
        query.sort,
        query.exact,
        Array.isArray(query.type)
          ? [...query.type].map(String).sort().join(",")
          : query.type,
      ]
        .map((value) => encodeURIComponent(String(value ?? "")))
        .join("_");
    },
  },
);
