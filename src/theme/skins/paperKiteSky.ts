const primary = "33, 89, 167";
const background = "237, 245, 254";
const panel = "249, 252, 255";
const text = "#192c46";
const secondary = "#3b526c";

export const paperKiteSky = {
  id: "paper-kite-sky",
  labelKey: "setting.general.theme_skin_paper_kite_sky",
  mode: "light",
  cssVariables: {
    "--skin-primary-rgb": primary,
    "--skin-base-rgb": background,
    "--skin-panel-rgb": panel,
    "--skin-text": text,
    "--skin-secondary": secondary,
  },
  themeOverrides: {
    common: {
      primaryColor: `rgb(${primary})`,
      primaryColorHover: "#306ab5",
      primaryColorPressed: "#194681",
      primaryColorSuppl: `rgb(${primary})`,
      textColor1: text,
      textColor2: "#304964",
      textColor3: secondary,
      bodyColor: `rgb(${background})`,
      cardColor: `rgb(${panel})`,
      modalColor: `rgb(${panel})`,
      popoverColor: "#f9fcff",
      borderColor: "#d0dfef",
      hoverColor: `rgba(${primary}, 0.09)`,
    },
  },
} as const;
