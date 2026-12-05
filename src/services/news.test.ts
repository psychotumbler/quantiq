import { describe, expect, it } from "vitest";
import { mentionsCompany } from "./news";

// Headlines from the 5 Dec 2026 sweep of the bots' picks.
describe("mentionsCompany (stock-page news relevance)", () => {
  it.each([
    ["Venus Remedies Q1 net profit rises 118% to ₹22.97 crore", "VENUSREM.NS", "Venus Remedies Limited"],
    ["Why Is Jay Bharat Maruti Share Price Falling Key Reasons", "JAYBARMARU.NS", "Jay Bharat Maruti Limited"],
    ["Kamdhenu (NSEI:KAMDHENU) - Stock Analysis", "KAMDHENU.NS", "Kamdhenu Ventures Limited"],
    ["MAN Industries bags ₹1,200 crore pipe supply orders", "MANINDS.NS", "MAN INDUSTRIES (INDIA) LTD"],
    ["RIL gets ‘overweight’ rating from Morgan Stanley, brokerage sees up to 28% upside", "RELIANCE.NS", "Reliance Industries Limited"],
    ["Tata Motors Passenger Vehicles records Q2 loss on exceptional charges", "TMPV.NS", "Tata Motors Passenger Vehicles Limited"],
    ["Udaya Kumar Hebbar Assumes Charge as Karnataka Bank MD & CEO", "KTKBANK.NS", "The Karnataka Bank Limited"],
    ["Great Eastern Shipping Co Ltd (BOM:500620) Q3 2026 Earnings Call Highlights", "GESHIP.NS", "The Great Eastern Shipping Company Limited"],
  ])("keeps: %s", (title, sym, name) => expect(mentionsCompany(title, sym, name)).toBe(true));

  it.each([
    ["Gemini Horoscope Tomorrow, 4 December 2026: Venus in Libra, Children Bring Happy News", "VENUSREM.NS", "Venus Remedies Limited"],
    ["Cathie Wood Just Bought $6.1 Million of This Tumbling Crypto Stock", "VENUSREM.NS", "Venus Remedies Limited"],
    ["AUTO PINS (INDIA) LTD. Stock/Share price , NSE/BSE Forecast News and Live Quotes", "JAYBARMARU.NS", "Jay Bharat Maruti Limited"],
    ["Gold Rate Today in Bangalore, 05 Dec 2026 - Live 18K, 22K & 24K Gold Prices", "KTKBANK.NS", "The Karnataka Bank Limited"],
    ["Vodafone Idea held on to 200 million user mark in October: Trai data", "MANINDS.NS", "MAN INDUSTRIES (INDIA) LTD"],
    ["Stocks to watch today, December 2: Coal India, NMDC, Tata Consumer, Poonawalla Fincorp", "NITINSPIN.NS", "Nitin Spinners Limited"],
  ])("drops: %s", (title, sym, name) => expect(mentionsCompany(title, sym, name)).toBe(false));
});
