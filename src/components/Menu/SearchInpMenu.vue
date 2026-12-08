<template>
  <ContextMenu
    :x="dropdownX"
    :y="dropdownY"
    :show="dropdownShow"
    :options="dropdownOptions"
    class="search-inp-menu"
    @select="dropdownShow = false"
    @clickoutside="dropdownShow = false"
  />
</template>

<script setup lang="ts">
import type { DropdownOption } from "naive-ui";
import ContextMenu from "./ContextMenu.vue";
import { renderIcon, copyData, getClipboardData } from "@/utils/helper";
import { useStatusStore } from "@/stores";
import { useI18n } from "vue-i18n";

const { t } = useI18n();

const emit = defineEmits<{
  // 直接搜索
  toSearch: [value: string];
}>();

const statusStore = useStatusStore();

// 右键菜单数据
const dropdownX = ref<number>(0);
const dropdownY = ref<number>(0);
const dropdownShow = ref<boolean>(false);
const dropdownOptions = ref<DropdownOption[]>([]);

const paste = async (search: boolean) => {
  const text = await getClipboardData();
  if (!text) return;

  if (search) {
    statusStore.searchInputValue = text;
    emit("toSearch", text);
  } else {
    statusStore.searchInputValue += text;
  }
};

const openDropdown = async (e: MouseEvent) => {
  e.preventDefault();
  dropdownShow.value = false;
  await nextTick();

  dropdownOptions.value = [
    {
      key: "copy",
      label: t("search.copy_input"),
      show: !!statusStore.searchInputValue,
      props: { onClick: () => copyData(statusStore.searchInputValue) },
      icon: renderIcon("Copy"),
    },
    {
      key: "paste",
      label: t("search.paste_input"),
      props: { onClick: () => paste(false) },
      icon: renderIcon("Paste"),
    },
    {
      key: "paste-search",
      label: t("search.paste_and_search"),
      props: { onClick: () => paste(true) },
      icon: renderIcon("Search"),
    },
  ];
  dropdownX.value = e.clientX;
  dropdownY.value = e.clientY;
  dropdownShow.value = true;
};

defineExpose({ openDropdown });
</script>
