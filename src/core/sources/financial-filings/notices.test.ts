import { describe, expect, it } from "vitest";
import { considerationAud, isPassiveHolder, noticeKind, readDirectorNotices, readHolderNotice } from "./notices";

// The layouts are those FinancialFilings returned for real notices in December 2026; names and figures are made up.
const EXAMPLE = "Example: on-market trade, off-market trade, exercise of options, issue<br>of securities under dividend reinvestment plan, participation in buy-<br>back";
const form3y = (o: { klass?: string; acquired?: string; disposed?: string; value?: string; nature?: string } = {}) => `<!-- page 1 -->

**Appendix 3Y Change of Director’s Interest Notice** 

|**Name of entity**|**Made-up Mining Ltd**|
|---|---|

|**Name of Director**|Alex Example|
|---|---|
|**Date of last notice**|31 August 2026|

#### **Part 1 - Change of director’s relevant interests in securities** 

Note: In the case of a company, interests which come within paragraph (i) should be disclosed in this part. 

|**Date of change**|24 December 2026|
|---|---|
|**No. of securities held prior to change**|10,000|
|**Class**|${o.klass ?? "Fully paid ordinary shares"}|
|**Number acquired**|${o.acquired ?? "10,000"}|
|**Number disposed**|${o.disposed ?? "Nil"}|
|**Value/Consideration**<br>Note: If consideration is non-cash, provide details and estimated valuation|${o.value ?? "$3.65 per share"}|
|**No. of securities held after change**|20,000|

+ See chapter 19 for defined terms. 

Appendix 3Y  Page 1 

<!-- page 2 -->

|**Nature of change**<br>${EXAMPLE}|${o.nature ?? "On-market trade"}|
|---|---|

### **Part 2 – Change of director’s interests in contracts** 

|**Nature of interest**|N/A|
|---|---|
`;

describe("readDirectorNotices", () => {
  it("reads a purchase on market with a price per share", () => {
    expect(readDirectorNotices(form3y())).toEqual([{ status: "read", director: "Alex Example", side: "buy", valueAud: "36500.00", nature: "On-market trade" }]);
  });

  it("reads a form whose second page arrives as running text", () => {
    const text = `**Appendix 3Y** 

|**Name of Director**|Sam Sample|
|---|---|
|**Date of last notice**|21 August 2026|
|**No. of securities held prior to**<br>**change**|50,000,000 Shares, comprising:<br>1. 46,000,000 Shares held by a fund|
|**Class**|Shares|
|**Number acquired**|4,000,000 Shares acquired by the fund|
|**Number disposed**|Nil|

> + See chapter 19 for defined terms. 

01/01/2011 

Appendix 3Y  Page 1 

<!-- page 2 -->

**Appendix 3Y Change of Director’s Interest Notice** 

**Value/Consideration** $0.05 per Share (aggregate consideration $200,000) Note: If consideration is non-cash, provide details and estimated valuation **No. of securities held after change** 54,000,000 Shares **Nature of change** On-market trade Example: on-market trade, off-market trade, exercise of options, issue of securities under dividend reinvestment plan, participation in -back <u>buy</u> 

### **Part 2 – Change of director’s interests in contracts** `;
    expect(readDirectorNotices(text)).toEqual([{ status: "read", director: "Sam Sample", side: "buy", valueAud: "200000.00", nature: "On-market trade" }]);
  });

  it("does not take the form's own example for the answer", () => {
    expect(readDirectorNotices(form3y({ nature: "Shares received as a gift" }))[0]).toMatchObject({ side: "other", valueAud: null });
  });

  it("counts grants, plans and options as other changes", () => {
    for (const o of [
      { klass: "Performance Rights", value: "Nil", nature: "Grant approved at the annual general meeting" },
      { nature: "Issue of shares under the dividend reinvestment plan" },
      { nature: "Exercise of options followed by on-market trade" },
      { klass: "Listed options", nature: "On-market trade" },
      { disposed: "5,000" },
      { acquired: "Nil", disposed: "5,000", nature: "Transfer between two accounts of the director via an on-market sale. There is no change in the overall holding." },
    ])
      expect(readDirectorNotices(form3y(o))[0], JSON.stringify(o)).toMatchObject({ status: "read", side: "other" });
  });

  it("reads a sale, several forms in one release, and says when a field is missing", () => {
    expect(readDirectorNotices(form3y({ acquired: "Nil", disposed: "2,000", value: "$8,000.00", nature: "On market sale" }))[0]).toMatchObject({ side: "sell", valueAud: "8000.00" });
    const twoDays = "600 (21 Dec 2026)<br>155 (22 Dec 2026)<br>**Total number disposed: 755**";
    expect(readDirectorNotices(form3y({ acquired: "nil", disposed: twoDays, value: "$28.10 per share", nature: "On market trade" }))[0]).toMatchObject({ side: "sell", valueAud: "21215.50" });
    expect(readDirectorNotices(form3y() + form3y())).toHaveLength(2);
    expect(readDirectorNotices(form3y().replace("Number disposed", "Something else"))).toEqual([{ status: "unreadable", reason: "a field of the form is missing" }]);
    expect(readDirectorNotices("A letter to shareholders")).toEqual([{ status: "unreadable", reason: "not an Appendix 3Y" }]);
  });
});

describe("considerationAud", () => {
  it("tells a total from a price", () => {
    expect(considerationAud("$36,500", "10,000")).toBe("36500.00");
    // $3.65 for 10,000 shares is below the lowest price an ASX share trades at, so it is the price of one.
    expect(considerationAud("$3.65", "10,000")).toBe("36500.00");
    expect(considerationAud("Average price of $3.65 (total $36,500)", "10,000")).toBe("36500.00");
  });

  it("gives nothing when the amounts are unclear, disagree or are in another currency", () => {
    expect(considerationAud("$10,000 and $12,000", "10,000")).toBeNull();
    expect(considerationAud("$3.65 per share, total $90,000", "10,000")).toBeNull();
    expect(considerationAud("US$36,500", "10,000")).toBeNull();
    expect(considerationAud("$3.65 per share", "6,000 and 4,000")).toBeNull();
    expect(considerationAud("N/A", "10,000")).toBeNull();
  });

  it("uses a stated total when sales over several days add up to it", () => {
    expect(considerationAud("$2.50 per share", "6,000 (21 Dec 2026) 4,000 (22 Dec 2026) Total number disposed: 10,000")).toBe("25000.00");
    expect(considerationAud("$2.50 per share", "10,000 (21 December 2026)")).toBe("25000.00");
    expect(considerationAud("$2.50 per share", "6,000 (21 Dec 2026) 4,000 (22 Dec 2026) Total number disposed: 11,000")).toBeNull();
  });
});

const newNotice = (o: { holder: string; row: string }) => `# **Substantial Holding Notice** 

### **_Corporations Act 2001_ Section 671BB** 

#### **1. Details of** **_Chapter 6C body_** 

**Name of** **_Chapter 6C body_** MADE-UP MINING LTD (MUM) **_Chapter 6C body_ ’s ACN/ARSN/APFRN and NFPFRN (if applicable)** 123 456 789 

#### **2. Details of** **_substantial holder_**<sup>**(4)**</sup> 

${o.holder}

#### **3. Reason for notice** 

#### **HOLDING PERCENTAGE IN THE CHAPTER 6C BODY** 

||**Previous notice**<br>**(Leave blank if initial notic**<br>|**e)**|**This notice**<br>|||
|---|---|---|---|---|---|
|Date of notice:|08/12/2026||24/12/2026|||
|Total number of votes attached to all voting**_securities_**in the**_Chapter 6C_**<br>**_body_**|446,000,000|100%|491,000,000|100%||
|**_Holding percentage_ (A)**<sup>**(6)**</sup>|33,000,000|7.43 %|46,000,000|9.52 %|+2.09 %|
${o.row}
`;

describe("readHolderNotice", () => {
  it("reads a change on the new notice, with the labels printed before the answers", () => {
    const n = newNotice({
      holder: "**Name: ACN/ARSN/APFRN and NFPFRN (if applicable)** Refer Annexure 4 \n\nSample Partners Pty Limited and its associates (refer Annexure 4) ",
      row: "|**_Voting power_ in the****_Chapter 6C body_ (B)**<sup>**(6)**</sup>|23,000,000|5.29 %|33,000,000|6.82 %|+1.53 %|",
    });
    expect(readHolderNotice(n, false)).toEqual({ status: "read", company: "MADE-UP MINING LTD (MUM)", holder: "Sample Partners Pty Limited", beforePercent: "5.29", afterPercent: "6.82" });
  });

  it("reads a new holder on the new notice", () => {
    const n = newNotice({
      holder: "Name: <u>State Street Corporation and subsidiaries named in section 11 to this form</u> ACN/ARSN/APFRN and NFPFRN (if applicable) ",
      row: "|**_Voting power in the Chapter 6C body_** (B) ⁶|||3,000,000|5.08%||",
    });
    expect(readHolderNotice(n, true)).toEqual({ status: "read", company: "MADE-UP MINING LTD (MUM)", holder: "State Street Corporation", beforePercent: "0", afterPercent: "5.08" });
  });

  it("reads the notice laid out in tables", () => {
    const n = `## Substantial Holding Notice

| 1. Details of Chapter 6C body | 1. Details of Chapter 6C body |
| --- | --- |
| Name of Chapter 6C body | Made-up Rail Limited |
| Chapter 6C body's ACN/ARSN/APFRN and NFPFRN (if applicable) | 14 146 335 622 |

| 2. Details of substantial holder (4) | 2. Details of substantial holder (4) |
| --- | --- |
| Name: | Sample Group Limited ('SG'); and its controlled bodies corporate |
| ACN/ARSN/APFRN and NFPFRN (if applicable) | 122 169 279 |

| 3. Reason for noticeTick one option below (5) | 3. Reason for noticeTick one option below (5) |
| --- | --- |

| Holding percentage (A)(6) |  |  | 85,000,000 | 5.09% |  |
| Voting power in the Chapter 6C body (B)(6) |  |  | 85,000,000 | 5.09% |  |
`;
    expect(readHolderNotice(n, true)).toEqual({ status: "read", company: "Made-up Rail Limited", holder: "Sample Group Limited", beforePercent: "0", afterPercent: "5.09" });
  });

  it("reads the transitional Form 603", () => {
    const n = `# **Transitional Form 603** 

## **Notice of initial substantial holder** 

Chapter 6C body name MADE-UP HEALTH LIMITED ACN/ARSN/APFRN 106 523 611 **1. Details of substantial holder** Name ALEX AND SAM EXAMPLE ACN/ARSN/APFRN N/A - individual trustees Became substantial holder on 22/12/2026 

### **2. Details of voting power** 

|**Class of securities**|**Number of securities**|**Person's votes**|**Voting power**|
|---|---|---|---|
|Fully paid ordinary shares|20,000,000|20,000,000|5.68%|

### **3. Details of relevant interests** 

|**Holder of relevant interest**|**Nature of relevant interest**|**Class and number of securities**|
|---|---|---|
`;
    expect(readHolderNotice(n, true)).toEqual({ status: "read", company: "MADE-UP HEALTH LIMITED", holder: "ALEX AND SAM EXAMPLE", beforePercent: "0", afterPercent: "5.68" });
  });

  it("refuses figures that do not agree or are missing", () => {
    const holder = "Name: Sample Partners ACN/ARSN/APFRN ";
    const wrong = newNotice({ holder, row: "|Voting power in the Chapter 6C body (B)|1|5.29 %|2|6.82 %|+3.10 %|" });
    expect(readHolderNotice(wrong, false)).toMatchObject({ status: "unreadable" });
    expect(readHolderNotice(newNotice({ holder, row: "|Voting power in the Chapter 6C body (B)|||||" }), true)).toMatchObject({ status: "unreadable" });
    expect(readHolderNotice("Letter about our holding", true)).toEqual({ status: "unreadable", reason: "the company is not named" });
  });
});

it("knows holders who only pass shares through", () => {
  expect(["State Street Corporation", "Macquarie Group Limited", "UBS Group AG", "JPMorgan Chase & Co."].every(isPassiveHolder)).toBe(true);
  expect(isPassiveHolder("Sample Partners Pty Limited")).toBe(false);
});

it("reads only notices that could lead to a signal", () => {
  const change = "Change of Director's Interest Notice";
  expect(noticeKind("DIRS", "Appendix 3Y - Alex Example", change)).toBe("director");
  expect(noticeKind("DIRS", "Change of Director's Interest Notice x 2", null)).toBe("director");
  expect(noticeKind("DIRS", "Change of Director's Interest Notices x 2 - Options Expiry", change)).toBeNull();
  expect(noticeKind("DIRS", "Final Director's Interest Notice", "Final Director's Interest Notice")).toBeNull();
  expect(noticeKind("MRQ", "Becoming a substantial holder", null)).toBe("new_holder");
  expect(noticeKind("MRQ", "Sample Substantial Holding Notice", "Change in substantial holding")).toBe("holder_change");
  for (const title of ["Ceasing to be a substantial holder", "Becoming a substantial holder from MQG", "Becoming a substantial holder from MUFG", "Becoming a substantial holder for ABC"]) expect(noticeKind("MRQ", title, null), title).toBeNull();
  expect(noticeKind("ER", "Results", null)).toBeNull();
});
