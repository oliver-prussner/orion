/** A synthetic CommSec Holdings CSV in the real layout. Made-up account, codes and values. */
export function syntheticHoldingsCsv(rows = ["XYZ,1170,2.680,3.000,0.010,0.33,374.40,11.94,3510.00,87.75,11.70", "ABC,10,40.000,49.000,0.500,1.03,90.00,22.50,490.00,12.25,5.00"], total = "4000.00"): string {
  return [
    "Account Number: 0000000",
    '"Share Holdings    As of 11:54:49 am Sydney Time, 30 Jun. 2025"',
    "Code,Avail Units,Purchase $,Last $,Change $,Chg %,Profit/Loss $,P/L %,Mkt Value $,Wgt %,Value Chg $",
    "CHESS",
    ...rows,
    `Subtotal,,,,,,464.40,13.14,${total},100.00,16.70`,
    "Issuer Sponsored Holdings",
    "There are no Issuer Sponsored holdings on this account.",
    `Total,,,,,,464.40,13.14,${total},100.00,16.70`,
    "",
  ].join("\r\n");
}
