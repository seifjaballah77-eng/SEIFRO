const { contextBridge } = require("electron");

contextBridge.exposeInMainWorld("seifro", Object.freeze({
  platform: process.platform,
  version: "0.1.0",
  brand: "SEIFRO"
}));