// Reading a strict network (a symmetric NAT) from the public addresses the STUN servers report.
import { describe, expect, it } from "vitest";
import { addressVaries } from "./app/network.js";

describe("addressVaries", () => {
  it("is false when both servers report one address and port", () => {
    expect(addressVaries([{ address: "203.0.113.7", port: 40000 }, { address: "203.0.113.7", port: 40000 }])).toBe(false);
  });

  it("is true when one hidden local port is given two public ports", () => {
    // As Chrome reports them with local addresses hidden: related address 0.0.0.0, port 0.
    const hidden = { relatedAddress: "0.0.0.0", relatedPort: 0, protocol: "udp" };
    expect(addressVaries([{ address: "203.0.113.7", port: 43657, ...hidden }, { address: "203.0.113.7", port: 43656, ...hidden }])).toBe(true);
  });

  it("is true when the public address itself differs", () => {
    expect(addressVaries([{ address: "203.0.113.7", port: 40000 }, { address: "203.0.113.8", port: 40000 }])).toBe(true);
  });

  it("does not compare different local ports, or the two address families", () => {
    expect(
      addressVaries([
        { address: "203.0.113.7", port: 40000, relatedAddress: "192.168.1.5", relatedPort: 50001 },
        { address: "203.0.113.7", port: 40001, relatedAddress: "10.0.0.5", relatedPort: 50002 },
        { address: "2001:db8::7", port: 50003 },
        { address: "203.0.113.7", port: 40002 },
      ]),
    ).toBe(false);
  });

  it("is false with one answer, or none", () => {
    expect(addressVaries([])).toBe(false);
    expect(addressVaries([{ address: "203.0.113.7", port: 40000 }])).toBe(false);
    expect(addressVaries([{ address: null, port: null }, { address: "203.0.113.7", port: 40000 }])).toBe(false);
  });
});
