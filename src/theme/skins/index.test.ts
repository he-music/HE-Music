import { darkTheme, NConfigProvider, NList, NListItem } from "naive-ui";
import { describe, expect, it } from "vitest";
import { createSSRApp, h } from "vue";
import { renderToString } from "vue/server-renderer";
import { immersiveSkins } from "./index";

describe("沉浸皮肤的列表主题", () => {
  it.each(immersiveSkins)("$id 可以渲染带边框的设备列表", async (skin) => {
    const app = createSSRApp({
      render: () =>
        h(
          NConfigProvider,
          {
            theme: skin.mode === "dark" ? darkTheme : null,
            themeOverrides: skin.themeOverrides,
          },
          () => h(NList, { bordered: true }, () => h(NListItem, null, () => "当前设备")),
        ),
    });

    const html = await renderToString(app);
    expect(html).toContain("n-list--bordered");
    expect(html).toContain("当前设备");
  });
});
