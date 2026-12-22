import { h } from "vue";
import { t } from "@/i18n";

let isLoginModalOpened = false;
// 用户登录
export const openUserLogin = async (showTip: boolean = false) => {
  if (showTip) window.$message.warning(t("message.login_required"));
  if (isLoginModalOpened) return;
  isLoginModalOpened = true;
  const { default: Login } = await import("@/components/Modal/Login/Login.vue");
  const modal = window.$modal.create({
    preset: "card",
    transformOrigin: "center",
    autoFocus: false,
    maskClosable: false,
    closeOnEsc: false,
    closable: false,
    style: { width: "400px" },
    content: () => {
      return h(Login, { onClose: () => modal.destroy() });
    },
    onAfterLeave: () => {
      isLoginModalOpened = false;
    },
  });
};

export const openCaptcha = async (scene: number, meta: string): Promise<string | null> => {
  const { default: Captcha } = await import("@/components/Modal/Captcha.vue");
  return new Promise((resolve) => {
    let settled = false;
    const finish = (ticket: string | null) => {
      if (settled) return;
      settled = true;
      resolve(ticket);
    };
    const modal = window.$modal.create({
      preset: "card",
      transformOrigin: "center",
      autoFocus: false,
      style: { width: "375px" },
      title: t("modal.security_verify"),
      maskClosable: false,
      content: () => {
        return h(Captcha, {
          scene,
          meta,
          onSuccess: (ticket: string) => {
            modal.destroy();
            finish(ticket);
          },
        });
      },
      onClose: () => finish(null),
    });
  });
};
