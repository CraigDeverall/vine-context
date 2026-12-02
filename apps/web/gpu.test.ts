// Which chat models a computer's graphics can run, and telling a lost device from any other failure.
import { describe, expect, it } from "vitest";
import { fit, GpuLost, isGpuLoss, plainly, type Gpu } from "./models/gpu.js";
import { LOCAL_MODELS } from "./models/provider.js";

const good: Gpu = { adapter: true, software: false, f16: true, workgroupBytes: 32 << 10, memoryGb: 8 };
const [small, large] = LOCAL_MODELS;

describe("fit", () => {
  it("lets both models run on ordinary graphics with 8 GB or more", () => {
    expect(fit(good, small.vramMb).state).toBe("ok");
    expect(fit(good, large.vramMb).state).toBe("ok");
    // A browser that doesn't say how much memory there is isn't held against the model.
    expect(fit({ ...good, memoryGb: undefined }, large.vramMb).state).toBe("ok");
  });

  it("rules a model out where it is certain it can't run", () => {
    expect(fit({ ...good, adapter: false }, small.vramMb)).toMatchObject({ state: "no", why: expect.stringContaining("WebGPU") });
    expect(fit({ ...good, software: true }, small.vramMb).state).toBe("no");
    expect(fit({ ...good, f16: false }, small.vramMb)).toMatchObject({ state: "no", why: expect.stringContaining("half-precision") });
    expect(fit({ ...good, workgroupBytes: 16 << 10 }, small.vramMb).state).toBe("no");
    // 1 GB in the whole computer, and the small model wants 1.6 GB for itself.
    expect(fit({ ...good, memoryGb: 1 }, small.vramMb).state).toBe("no");
    // 2 GB, and the larger wants 2.2 GB.
    expect(fit({ ...good, memoryGb: 2 }, large.vramMb).state).toBe("no");
  });

  it("doubts a model that would take most of the computer's memory, without ruling it out", () => {
    expect(fit({ ...good, memoryGb: 4 }, small.vramMb).state).toBe("ok");
    expect(fit({ ...good, memoryGb: 2 }, small.vramMb).state).toBe("unlikely");
    expect(fit({ ...good, memoryGb: 4 }, large.vramMb)).toMatchObject({ state: "unlikely", why: expect.stringContaining("2.2 GB") });
  });

  it("doubts a model that lost the graphics device here before", () => {
    expect(fit(good, small.vramMb, "2026-12-03T00:00:00Z")).toMatchObject({ state: "unlikely", why: expect.stringContaining("Last time") });
    // What is certain still comes first.
    expect(fit({ ...good, f16: false }, small.vramMb, "2026-12-03T00:00:00Z").state).toBe("no");
  });
});

describe("isGpuLoss", () => {
  it("knows what WebLLM and the browser say when the device is gone", () => {
    for (const said of [
      "Model not loaded before trying to complete ChatCompletionRequest. Please ensure you have called MLCEngine.reload(model) to load the model before initiating APIs",
      "The WebGPU device was lost while loading the model. This issue often occurs due to running out of memory (OOM).",
      "Device was lost. This can happen due to insufficient memory or other GPU constraints. Detailed error: [object GPUDeviceLostInfo]",
      "ID3D12Device::GetDeviceRemovedReason failed with DXGI_ERROR_DEVICE_HUNG (0x887A0006)",
    ])
      expect(isGpuLoss(new Error(said))).toBe(true);
    expect(isGpuLoss(Object.assign(new Error("gone"), { name: "DeviceLostError" }))).toBe(true);
  });

  it("leaves other failures alone", () => {
    expect(isGpuLoss(new Error("http://localhost:11434/v1/chat/completions answered 404"))).toBe(false);
    expect(isGpuLoss(new Error("Unexpected token in JSON"))).toBe(false);
  });

  it("says what happened in words that don't name the library", () => {
    const e = new GpuLost(small.id);
    expect(e.message).not.toMatch(/MLCEngine|reload\(/);
    expect(e.message).toMatch(/smaller model, a model server, or the forms/);
    expect(plainly(Object.assign(new Error("launch Chrome Canary"), { name: "ShaderF16SupportError" })).message).not.toMatch(/Canary/);
  });
});
