export const BEHAVIORS = {
  writer: { writeArticle: 3, designLayout: 2, explore: 2, socialize: 1, idle: 1 },
  designer: { writeArticle: 1, designLayout: 4, explore: 2, socialize: 1, idle: 1 },
  lurker: { writeArticle: 0.5, designLayout: 0.5, explore: 4, socialize: 3, idle: 2 },
};

// Also used to recognize unmodified starters from before behavior programs.
export const PERSONALITIES = {
  writer: { wander: 2, look: 2, follow: 1, addText: 5, retype: 4, drag: 2, restyle: 2, duplicate: 1, layer: 1, cross: 1, addShape: 1, addImage: 0.5, addSpread: 2.5, moveSpread: 0.3, idle: 1 },
  designer: { wander: 2, look: 2, follow: 1, addText: 1.5, retype: 1, drag: 4, restyle: 4, duplicate: 2, layer: 2, cross: 1.5, addShape: 4, addImage: 3, addSpread: 0.6, moveSpread: 0.3, idle: 1 },
  lurker: { wander: 4, look: 4, follow: 4, addText: 0.5, retype: 0.3, drag: 0.5, restyle: 0.5, duplicate: 0, layer: 0, cross: 0, addShape: 0.5, addImage: 0, addSpread: 0, moveSpread: 0, idle: 3 },
};

export const ACTIONS = [...new Set([...Object.keys(BEHAVIORS.writer), ...Object.keys(PERSONALITIES.writer)])];
