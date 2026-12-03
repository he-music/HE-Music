const primary = "255, 194, 183";
const background = "19, 12, 23";
const panel = "38, 25, 43";
const text = "#fff4f1";
const secondary = "#dfcddc";

export const tidalSpecimen = {
  id: "tidal-specimen",
  labelKey: "setting.general.theme_skin_tidal_specimen",
  mode: "dark",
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
      primaryColorHover: "#ffdbcc",
      primaryColorPressed: "#dab1e1",
      primaryColorSuppl: `rgb(${primary})`,
      textColor1: text,
      textColor2: "#eee0ea",
      textColor3: secondary,
      bodyColor: `rgb(${background})`,
      cardColor: `rgb(${panel})`,
      modalColor: `rgb(${panel})`,
      popoverColor: "#2a1c30",
      borderColor: "rgb(244 204 229 / 19%)",
      hoverColor: "rgb(244 204 229 / 10%)",
    },
  },
} as const;
