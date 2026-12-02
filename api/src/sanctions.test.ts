import { afterEach, describe, expect, mock, spyOn, test } from "bun:test";
import * as envModule from "./env";
import { ApiFailure } from "./http";
import { normalize, parseSdn, screen, setSanctioned } from "./sanctions";

afterEach(() => mock.restore());

const EVM = "0x1CAb8177ACe78b1B6B1c393371F4f2dCAE40CbEB";
const SOL = "42RLPACwZPx3vYYmxSueqsogfynBDqXK298EDsNoyoHi";
const BCH = "qpf2cphc5dkuclkqur7lhj2yuqq9pk3hmukle77vhq";

const refusal = (run: () => void) => {
  try {
    run();
    return null;
  } catch (error) {
    return error instanceof ApiFailure ? error.code : "other";
  }
};

describe("normalize", () => {
  test("lowercases case-insensitive formats, keeps base58 exact", () => {
    expect(normalize(` ${EVM} `)).toBe(EVM.toLowerCase());
    expect(normalize("BC1QXY2KGDYGJRSQTZQ2N0YRF2493P83KKFJHX0WLH")).toBe("bc1qxy2kgdygjrsqtzq2n0yrf2493p83kkfjhx0wlh");
    expect(normalize(`bitcoincash:${BCH.toUpperCase()}`)).toBe(BCH);
    expect(normalize(SOL)).toBe(SOL);
    expect(normalize("TNiq9AXBp9EjUqhDhrwrfvAA8U3GUQZH81")).toBe("TNiq9AXBp9EjUqhDhrwrfvAA8U3GUQZH81");
  });
});

describe("parseSdn", () => {
  test("reads every digital currency address, nothing else", () => {
    const xml = `<sdnEntry><idList>
      <id><uid>1</uid><idType>Passport</idType><idNumber>X123</idNumber></id>
      <id><uid>2</uid><idType>Digital Currency Address - ETH</idType>
        <idNumber>${EVM}</idNumber></id>
      <id><uid>3</uid><idType>Digital Currency Address - SOL</idType><idNumber>${SOL}</idNumber></id>
    </idList></sdnEntry>`;
    expect(parseSdn(xml)).toEqual([EVM, SOL]);
  });
});

describe("screen", () => {
  test("refuses a listed address in any form, passes others and blanks", () => {
    setSanctioned([EVM, SOL]);
    expect(refusal(() => screen([undefined, EVM.toLowerCase()], "browse"))).toBe("restricted");
    expect(refusal(() => screen([SOL], "transact"))).toBe("restricted");
    expect(refusal(() => screen([SOL.toLowerCase(), undefined], "transact"))).toBeNull();
  });

  test("refuses SANCTIONS_EXTRA addresses too", () => {
    setSanctioned([SOL]);
    spyOn(envModule, "env").mockReturnValue(envModule.parseEnv({ SANCTIONS_EXTRA: ` ${BCH} , ` }));
    expect(refusal(() => screen([`bitcoincash:${BCH.toUpperCase()}`], "browse"))).toBe("restricted");
  });

  test("before the list has loaded: quotes pass, transactions wait", () => {
    setSanctioned(null);
    spyOn(envModule, "env").mockReturnValue(envModule.parseEnv({ SANCTIONS_EXTRA: EVM }));
    expect(refusal(() => screen([SOL], "browse"))).toBeNull();
    expect(refusal(() => screen([SOL], "transact"))).toBe("unavailable");
    expect(refusal(() => screen([EVM], "browse"))).toBe("restricted");
  });
});
