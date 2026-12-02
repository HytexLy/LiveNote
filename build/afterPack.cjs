// Electron ships graphics card files for WebGPU and a software version of Vulkan.
// LiveNote draws with plain HTML and 2D canvases, so they only make the download bigger.
// Windows 10 and 11 already include d3dcompiler_47.dll, so Electron's copy isn't needed either.
const { rmSync } = require('node:fs')
const { join } = require('node:path')

const UNUSED = ['d3dcompiler_47.dll', 'dxcompiler.dll', 'dxil.dll', 'vk_swiftshader.dll', 'vk_swiftshader_icd.json', 'vulkan-1.dll']

exports.default = async function afterPack({ appOutDir }) {
  for (const file of UNUSED) rmSync(join(appOutDir, file), { force: true })
}
