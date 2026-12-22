import { createRouter, createWebHashHistory, Router } from "vue-router";
import { openUserLogin } from "@/utils/authModals";
import { platform } from "@/platform";
import { isLogin } from "@/utils/auth";
import routes from "./routes";
import { usePlatformStore, useStatusStore } from "@/stores";
import { t } from "@/i18n";
import { closeOverlaysBeforeNavigation, getOverlayHistory } from "@/utils/overlayHistory";

// 提前安装弹层监听，保证 popstate 先由弹层消费，再交给 Vue Router。
getOverlayHistory();

// 基础配置
const router: Router = createRouter({
  history: createWebHashHistory(import.meta.env.BASE_URL),
  routes,
  // 保留滚动
  // scrollBehavior(to, _, savedPosition) {
  //   if (savedPosition) {
  //     return new Promise((resolve) => {
  //       setTimeout(() => {
  //         resolve(savedPosition);
  //       }, 300);
  //     });
  //   } else if (to.hash) {
  //     return {
  //       el: to.hash,
  //       behavior: "smooth",
  //     };
  //   } else {
  //     return { top: 0, left: 0, behavior: "smooth" };
  //   }
  // },
});

// 前置守卫
router.beforeEach(async (to, from) => {
  if (to.fullPath !== from.fullPath) await closeOverlaysBeforeNavigation();
});

router.beforeEach((to, from) => {
  // console.log("前置守卫", to, from);
  // 进度条
  if (platform.kind !== "mygo" && to.path !== from.path) {
    window.$loadingBar?.start();
  }
  const platformStore = usePlatformStore();

  // 曲谱页面的必填参数每次导航都校验，覆盖同一路由仅修改 query 的情况。
  if (to.name === "song-sheet-music" || to.name === "sheet-music") {
    const required =
      to.name === "sheet-music" ? ["platform", "song_id", "id"] : ["platform", "song_id"];
    if (
      required.some((key) => {
        const value = to.query[key];
        return typeof value !== "string" || !value.trim();
      })
    ) {
      return { name: "403" };
    }
  }

  if (to.name === "local-playlist" && (typeof to.query.id !== "string" || !to.query.id.trim())) {
    return { name: "403" };
  }
  // 需要登录
  if (to.meta.needLogin && !isLogin()) {
    if (platform.kind !== "mygo") window.$loadingBar?.error();
    window.$message?.warning(t("message.login_required"));
    openUserLogin();
    return false;
  }

  if (to.name === "playlist" || to.name === "user-playlist") {
    const { id, platform: playlistPlatform } = to.query;
    if (typeof id !== "string" || !id.trim() || id === "0") return { name: "403" };
    if (
      to.name === "playlist" &&
      (typeof playlistPlatform !== "string" || !playlistPlatform.trim())
    ) {
      return { name: "403" };
    }
  }

  // 需要客户端
  // Provider availability permits navigation while shell sessions initialize.
  // The page owns its ready/authorization gates for actual file operations.
  const nativeFilesRoute =
    platform.kind === "mygo" &&
    Boolean(platform.files) &&
    to.matched.some(
      (route) =>
        route.name === "local" || route.name === "download" || route.name === "local-playlist",
    );
  if (to.meta.needApp && !nativeFilesRoute) {
    window.$message?.warning(t("message.client_only_function"));
    return "/403";
  }

  // 后台加载平台信息，让主框架先渲染。
  if (!to.meta.offline && !platformStore.platforms.length) {
    void platformStore.loadPlatforms().catch((error) => {
      console.error("加载平台列表失败：", error);
      if (platform.kind !== "mygo") window.$loadingBar?.error();
    });
  }

  return;
});

// 后置守卫
router.afterEach(() => {
  // 进度条
  if (platform.kind !== "mygo") window.$loadingBar?.finish();

  // 以搜索路由为准同步搜索框，确保所有搜索入口及前进、后退行为一致
  const currentRoute = router.currentRoute.value;
  const keyword = currentRoute.query.keyword;
  if (currentRoute.name === "search" && typeof keyword === "string") {
    useStatusStore().searchInputValue = keyword;
  }
});

export default router;
