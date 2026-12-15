// what each kind of bot likes to do (relative weights)
export const PERSONALITIES = {
  writer: { wander: 2, look: 2, follow: 1, addText: 5, retype: 4, drag: 2, restyle: 2, duplicate: 1, layer: 1, cross: 1, addShape: 1, addImage: 0.5, remove: 1.5, addSpread: 2.5, moveSpread: 0.3, removeSpread: 0.3, idle: 1 },
  designer: { wander: 2, look: 2, follow: 1, addText: 1.5, retype: 1, drag: 4, restyle: 4, duplicate: 2, layer: 2, cross: 1.5, addShape: 4, addImage: 3, remove: 1.5, addSpread: 0.6, moveSpread: 0.3, removeSpread: 0.3, idle: 1 },
  editor: { wander: 2, look: 3, follow: 1.5, addText: 1.5, retype: 1, drag: 2, restyle: 1.5, duplicate: 1, layer: 1, cross: 1, addShape: 1, addImage: 1, remove: 1, addSpread: 3, moveSpread: 2, removeSpread: 1.2, idle: 1 },
  lurker: { wander: 4, look: 4, follow: 4, addText: 0.5, retype: 0.3, drag: 0.5, restyle: 0.5, duplicate: 0, layer: 0, cross: 0, addShape: 0.5, addImage: 0, remove: 0.5, addSpread: 0, moveSpread: 0, removeSpread: 0, idle: 3 },
};
