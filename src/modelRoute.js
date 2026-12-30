export const effortNames = {
  none: "关闭",
  minimal: "极低",
  low: "低",
  medium: "中",
  high: "高",
  xhigh: "超高",
  max: "最高",
  ultra: "Ultra",
  persistent: "持续",
};

export const effortKey = (account, model) =>
  JSON.stringify([account, model.trim()]);

export function effortOptions(data, model, kind) {
  const selected = data?.models?.find((m) =>
    model.trim() ? m.id === model.trim() : kind === "codex" && m.default,
  );
  const known = Array.isArray(selected?.efforts);
  const levels = known
    ? selected.efforts.filter((v) => Object.hasOwn(effortNames, v))
    : ["low", "medium", "high"];
  return {
    known,
    vision: selected?.vision,
    levels,
    defaultLabel: levels.includes(selected?.defaultEffort)
      ? "默认 · " + effortNames[selected.defaultEffort]
      : "默认",
  };
}

export function currentAI(ui, profiles = []) {
  const account = ui.ai?.account || ui.provider || "codex";
  const profile = profiles.find((a) => a.id === account);
  const model = ui.ai?.models?.[account] ?? profile?.model ?? "";
  const effort = ui.ai?.efforts?.[effortKey(account, model)] || "";
  const effortLabel = Object.hasOwn(effortNames, effort)
    ? effortNames[effort]
    : "";
  const label = profile
    ? profile.name +
      " · " +
      (model || (profile.kind === "codex" ? "Codex 默认" : "未选模型")) +
      (effortLabel ? " · 推理" + effortLabel : "")
    : "请重新选择账号";
  return {
    route: { account, model, ...(effortLabel ? { effort } : {}) },
    provider: label,
    usesCodex: profile?.kind === "codex",
    allowCrops:
      ui.figureCrops !== false && ui.ai?.textOnly !== effortKey(account, model),
    effortLabel,
    shortModel:
      model || (profile?.kind === "codex" ? "Codex 默认" : "选择模型"),
  };
}
