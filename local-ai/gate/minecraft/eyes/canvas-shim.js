// prismarine-viewer asks for 'canvas' (a Node package) in code the browser never runs; this stands in for it.
module.exports = { createCanvas: (w, h) => Object.assign(document.createElement("canvas"), { width: w, height: h }), loadImage: () => Promise.reject(new Error("no canvas")) };
