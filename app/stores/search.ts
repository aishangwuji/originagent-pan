import { defineStore, skipHydrate, storeToRefs } from "pinia";
import { useLocalStorage } from "@vueuse/core";
export { storeToRefs };

export type SearchType = "resource" | "ai";

export const useSearchStore = defineStore("search", () => {
  const searchHistory = useLocalStorage<string[]>("searchHistory", []);
  const searchType = useLocalStorage<SearchType>("searchType", "resource");

  // 旧版本曾把音乐作为搜索类型持久化，升级后统一归到资源搜索
  if ((searchType.value as string) === "music") {
    searchType.value = "resource";
  }

  const addSearchHistory = (keyword: string) => {
    if (!keyword.trim()) return;
    const index = searchHistory.value.indexOf(keyword);
    if (index > -1) {
      searchHistory.value.splice(index, 1);
    }
    searchHistory.value.unshift(keyword);
    if (searchHistory.value.length > 20) {
      searchHistory.value.pop();
    }
  };

  const clearSearchHistory = () => {
    searchHistory.value = [];
  };

  return {
    searchHistory: skipHydrate(searchHistory),
    searchType: skipHydrate(searchType),
    addSearchHistory,
    clearSearchHistory,
  };
});
