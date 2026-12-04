<template>
  <div class="setting-type">
    <div class="set-list">
      <n-h3 prefix="bar">
        {{ t("setting.about.about_software") }}
      </n-h3>
      <n-card class="set-item">
        <n-flex align="center" class="about">
          <SvgIcon name="HEMusic" size="26" />
          <n-text class="logo-name"> HE-Music </n-text>
          <n-tag :bordered="false" size="small" type="primary">
            {{ packageJson.version }}
          </n-tag>
        </n-flex>
        <n-button :loading="checkingUpdate" type="primary" strong secondary @click="checkUpdate">
          {{
            checkingUpdate
              ? t("setting.about.checking_update")
              : viewingUpdate
                ? t("updates.view")
                : t("setting.about.check_update")
          }}
        </n-button>
      </n-card>
      <n-card class="set-item">
        <n-text>{{ t("setting.about.user_agreement") }}</n-text>
        <n-button strong secondary @click="openUserAgreement">
          {{ t("setting.about.view_agreement") }}
        </n-button>
      </n-card>
      <n-card class="set-item mobile-client">
        <n-flex :wrap="false" align="center" class="mobile-client-info">
          <div class="mobile-client-icon">
            <SvgIcon name="Phone" :size="24" />
          </div>
          <div class="mobile-client-copy">
            <n-text class="name" strong>
              {{ t("setting.about.mobile_app") }}
            </n-text>
            <n-text class="description" :depth="3">
              {{ t("setting.about.mobile_app_description") }}
            </n-text>
          </div>
        </n-flex>
        <n-button type="primary" strong secondary @click="openLink(MOBILE_APP_RELEASE_URL)">
          <template #icon>
            <SvgIcon name="Download" />
          </template>
          {{ t("setting.about.download_mobile_app") }}
        </n-button>
      </n-card>
      <n-collapse-transition :show="!!updateData">
        <n-card class="set-item update-data">
          <n-flex class="version">
            <n-text>
              {{ t("setting.about.latest_version") }}
            </n-text>
            <n-tag :bordered="false" size="small" type="primary">
              {{ newVersion?.version || "v0.0.0" }}
            </n-tag>
            <n-tag v-if="newVersion?.prerelease" class="test" size="small" type="warning">
              {{ t("setting.about.beta_version") }}
            </n-tag>
            <n-text :depth="3" class="time">
              {{ newVersion?.time }}
            </n-text>
          </n-flex>
          <div class="markdown-body" @click="jumpLink" v-html="newVersion?.changelog" />
        </n-card>
      </n-collapse-transition>
    </div>
    <div class="set-list">
      <n-h3 prefix="bar"> {{ t("common.special_thanks") }} </n-h3>
      <n-flex :size="12" class="link">
        <n-card
          v-for="item in contributors"
          :key="item.name"
          class="link-item"
          hoverable
          @click="openLink(item.url)"
        >
          <n-flex vertical :gap="4">
            <n-text class="name" strong> {{ item.name }} </n-text>
            <n-text class="tip" :depth="3" style="font-size: 12px">
              {{ t(item.descriptionKey) }}
            </n-text>
          </n-flex>
        </n-card>
      </n-flex>
    </div>
    <div class="set-list">
      <n-h3 prefix="bar">
        {{ t("setting.about.community_and_news") }}
      </n-h3>
      <n-flex class="link">
        <n-card
          v-for="(item, index) in communityData"
          :key="index"
          class="link-item"
          hoverable
          @click="openLink(item.url)"
        >
          <SvgIcon :name="item.icon" :size="26" />
          <n-text class="name">
            {{ item.name }}
          </n-text>
        </n-card>
      </n-flex>
    </div>
    <div class="set-list">
      <n-h3 prefix="bar">
        {{ t("setting.about.history_version") }}
      </n-h3>
      <n-collapse-transition :show="oldVersion?.length > 0">
        <n-collapse accordion>
          <n-collapse-item
            v-for="(item, index) in oldVersion"
            :key="index"
            :title="item.version"
            :name="item.version"
          >
            <n-card class="set-item update-data">
              <n-flex class="version" justify="space-between">
                <n-tag :bordered="false" size="small" type="primary">
                  {{ item?.version || "v0.0.0" }}
                </n-tag>
                <n-text :depth="3" class="time">
                  {{ item?.time }}
                </n-text>
              </n-flex>
              <div class="markdown-body" @click="jumpLink" v-html="item?.changelog" />
            </n-card>
          </n-collapse-item>
        </n-collapse>
      </n-collapse-transition>
    </div>
  </div>
</template>

<script setup lang="ts">
import type { UpdateLogType } from "@/types/main";
import { openLink } from "@/utils/helper";
import { openUserAgreement } from "@/utils/modal";
import { getUpdateLog } from "@/utils/updateLog";
import { debounce } from "lodash-es";
import { useStatusStore } from "@/stores";
import "github-markdown-css/github-markdown.css";
import packageJson from "@/../package.json";
import { useI18n } from "vue-i18n";
import { platform } from "@/platform";
import { updatesState } from "@/platform/updates";
import { MOBILE_APP_RELEASE_URL } from "@/constants/links";

const { t } = useI18n();
const statusStore = useStatusStore();
const checkingUpdate = computed(() => platform.kind !== "mygo" && statusStore.updateCheck);
const viewingUpdate = computed(
  () => platform.kind === "mygo" && !!updatesState.value?.availableVersion,
);
let active = true;
onScopeDispose(() => {
  active = false;
});

const SPLAYER_URL = "https://github.com/SPlayer-Dev/SPlayer";

// 特别鸣谢
const contributors = [
  {
    name: "SPlayer",
    url: SPLAYER_URL,
    descriptionKey: "setting.about.credits.splayer",
  },
  {
    name: "mygo",
    url: "https://github.com/egoist/mygo",
    descriptionKey: "setting.about.credits.mygo",
  },
  {
    name: "mpv",
    url: "https://github.com/mpv-player/mpv",
    descriptionKey: "setting.about.credits.mpv",
  },
  {
    name: "applemusic-like-lyrics",
    url: "https://github.com/Steve-xmh/applemusic-like-lyrics",
    descriptionKey: "setting.about.credits.amll",
  },
  {
    name: "Folia",
    url: "https://github.com/chthollyphile/folia-major",
    descriptionKey: "setting.about.credits.folia",
  },
  {
    name: "PixiJS",
    url: "https://github.com/pixijs/pixijs",
    descriptionKey: "setting.about.credits.pixijs",
  },
  {
    name: "material-color-utilities",
    url: "https://github.com/material-foundation/material-color-utilities",
    descriptionKey: "setting.about.credits.material_color_utilities",
  },
  {
    name: "mtag",
    url: "https://github.com/tommyo123/mtag",
    descriptionKey: "setting.about.credits.mtag",
  },
  {
    name: "music-lib",
    url: "https://github.com/guohuiyuan/music-lib",
    descriptionKey: "setting.about.credits.music_lib",
  },
];

// 社区数据
const communityData = [
  {
    name: "SPlayer",
    url: SPLAYER_URL,
    icon: "Github",
  },
  {
    name: "HE-Music",
    url: packageJson.github,
    icon: "Github",
  },
  {
    name: computed(() => t("setting.about.official_blog")),
    url: packageJson.blog,
    icon: "RssFeed",
  },
];

// 更新日志数据
const updateData = ref<UpdateLogType[] | null>(null);

// 最新版本
const newVersion = computed<UpdateLogType | undefined>(() => updateData.value?.[0]);

// 历史版本
const oldVersion = computed<UpdateLogType[]>(() => {
  const oldData = updateData.value?.slice(1);
  return oldData ? oldData : [];
});

// 检查更新
const checkUpdate = debounce(
  async () => {
    if (platform.kind === "mygo") {
      try {
        await platform.updates?.check();
      } catch {
        if (active) window.$message?.error(t("updates.open_failed"));
      }
      return;
    }
    window.open(packageJson.github + "/releases", "_blank");
  },
  300,
  { leading: true, trailing: false },
);
onScopeDispose(() => checkUpdate.cancel());

// 链接跳转
const jumpLink = (e: MouseEvent) => {
  const target = e.target as HTMLElement;
  if (target.tagName !== "A") {
    return;
  }
  e.preventDefault();
  openLink((target as HTMLAnchorElement).href);
};

// 获取更新日志
const getUpdateData = async () => (updateData.value = await getUpdateLog());

onMounted(getUpdateData);
</script>

<style lang="scss" scoped>
.about {
  .logo-name {
    font-size: 16px;
  }
  .n-tag {
    border-radius: 6px;
  }
}
.mobile-client {
  border-color: rgba(var(--primary), 0.28);
  :deep(.n-card-content) {
    gap: 16px;
  }
  .mobile-client-info {
    min-width: 0;
  }
  .mobile-client-icon {
    display: flex;
    flex: 0 0 42px;
    align-items: center;
    justify-content: center;
    width: 42px;
    height: 42px;
    color: var(--primary-hex);
    background-color: rgba(var(--primary), 0.12);
    border-radius: 8px;
  }
  .mobile-client-copy {
    display: flex;
    flex-direction: column;
    gap: 2px;
    min-width: 0;
    .name {
      font-size: 16px;
    }
    .description {
      font-size: 12px;
    }
  }
  :deep(.n-card-content > .n-button) {
    flex-shrink: 0;
  }
  @media (max-width: 520px) {
    :deep(.n-card-content) {
      align-items: stretch;
      flex-direction: column;
    }
    .n-button {
      width: 100%;
    }
  }
}
.update-data {
  :deep(.n-card-content) {
    flex-direction: column !important;
    align-items: normal !important;
  }
  .version {
    padding-left: 4px;
    .n-tag {
      pointer-events: none;
      border-radius: 6px;
    }
    .time {
      margin-left: auto;
      font-size: 13px;
    }
  }
}
.link {
  .link-item {
    max-width: 200px;
    border-radius: 8px;
    cursor: pointer;
    :deep(.n-card-content) {
      display: flex;
      align-items: center;
      padding: 12px;
    }
    .n-icon {
      margin-right: 6px;
    }
  }
}
</style>
