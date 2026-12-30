// Standalone fictional records. Each visit gets new objects, including all edges.
export function sampleData() {
  const project = { id: "reading-lamp", name: "自适应阅读灯 · 虚构示例" };
  const papers = [
    {
      id: "timer",
      name: "定时灯",
      year: 2020,
      title: "A Timer for a Reading Lamp",
      zh: "用固定时段控制阅读灯",
      milestone: {
        track: "调光方法",
        task: "读者到来之前开灯，离开后关灯。",
        change: "把一天分成三个时段，每段使用固定亮度，为后续方法提供基线。",
        limits:
          "同一时段可能是晴天，也可能是阴天。只看时间无法感知桌面的实际亮度。",
      },
    },
    {
      id: "daylight",
      name: "日光感知",
      year: 2022,
      title: "Daylight Feedback for a Reading Lamp",
      zh: "让阅读灯随窗外日光调节亮度",
      milestone: {
        early: 2021,
        track: "调光方法",
        task: "光线不足时自动补光，日照充足时减少灯光。",
        change: "保留定时开关，在开灯时段加入照度传感器，按实测值调节亮度。",
        limits: "手影扫过传感器时，灯光可能出现短暂跳变。",
        version: "示例初稿只有定时控制，更新稿增加了光照反馈。",
      },
    },
    {
      id: "window",
      name: "窗边记录",
      year: 2022,
      title: "A Synthetic Daylight Log from Two Desks",
      zh: "两张书桌的模拟光照记录",
      milestone: {
        track: "评测数据",
        task: "在相同的光照变化下回放不同的调光方案。",
        change: "生成靠窗和靠墙两个位置的光照序列，加入云影与短时遮挡。",
        limits: "全部记录均为虚构，不能用于推断真实房间的节能效果。",
      },
    },
    {
      id: "smooth",
      name: "渐变调光",
      year: 2023,
      title: "Gradual Dimming under Passing Shadows",
      zh: "用短时平滑减少灯光跳变",
      milestone: {
        track: "调光方法",
        task: "区分短暂遮挡和持续变暗，减少亮度突变。",
        change: "在日光感知的基础上，取最近几次读数的中位数，再逐步调整亮度。",
        limits: "变化更平缓，但遇到持续变暗时，补光也会稍晚。",
        metrics: "用同一段模拟云影比较亮度跳变次数与补光延迟。",
      },
    },
    {
      id: "zones",
      name: "分区补光",
      year: 2024,
      title: "Independent Lighting Control for a Shared Desk",
      zh: "为同一张长桌的两端分别补光",
      milestone: {
        track: "空间设计",
        task: "靠窗一侧日照充足时，仍为另一侧提供足够的光线。",
        change: "复制日光感知控制器，分别读取两个位置的照度，独立驱动两盏灯。",
        limits: "使用的硬件数量已经改变，比较能耗时要把两个光源都算进去。",
      },
    },
  ].map((item) => ({
    ...item,
    project: project.id,
    venue: "虚构示例",
    authors: "示例研究组",
    entryType: "report",
    status:
      item.id === "daylight"
        ? "reading"
        : item.id === "timer"
          ? "done"
          : "unread",
    starred: item.id === "daylight",
    tags: [item.milestone.track],
  }));
  const edges = [
    [
      "timer",
      "daylight",
      "method",
      "加入传感器",
      "沿用定时开关，在开灯期间根据实测光照调节亮度。",
    ],
    [
      "daylight",
      "smooth",
      "method",
      "平滑读数",
      "传感器和反馈逻辑保持一致，在输入端过滤短时遮挡。",
    ],
    [
      "daylight",
      "zones",
      "method",
      "独立控制",
      "两个区域分别运行同一套反馈逻辑。",
    ],
    [
      "window",
      "zones",
      "data",
      "对照两处光照",
      "使用同一份记录中的两个测点，分别控制两盏灯。",
    ],
    [
      "timer",
      "window",
      "compare",
      "固定亮度基线",
      "用定时灯回放模拟日照，记录它在哪些时段补光过多。",
    ],
  ].map(([source, target, kind, label, why]) => ({
    id: source + "-" + target,
    source,
    target,
    kind,
    label,
    why,
  }));
  // Stagger the branches and leave room to try drawing another connection.
  const positions = {
    timer: { x: 0, y: 0 },
    daylight: { x: 336, y: -115 },
    window: { x: 336, y: 115 },
    smooth: { x: 685, y: -115 },
    zones: { x: 685, y: 115 },
  };
  return { project, papers, graph: { nodes: [], edges, positions } };
}
