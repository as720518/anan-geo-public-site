// geo-pay-1：用綠界「公開測試金鑰」簽一筆付款結果通知打到指定網址（只供測試環境驗證流程）。
// 用法：node scripts/geo-pay-stage-notify.mjs <origin> <MerchantTradeNo> <TradeAmt> [paid|simulate|fail|badmac] [TradeNo]
// 只會用公開測試商店 3002607 的金鑰；正式金鑰上線後，這種通知一律驗不過（這也是檢查項目）。
import { ECPAY_STAGE_TEST_CONFIG, computeCheckMacValue } from "../functions/lib/ecpay.js";

const [origin, tradeNo, amt, kind = "paid", ecpayNo = `26${Date.now().toString().slice(-14)}`] = process.argv.slice(2);
if (!origin || !tradeNo || !amt) {
  console.error("usage: node scripts/geo-pay-stage-notify.mjs <origin> <MerchantTradeNo> <TradeAmt> [paid|simulate|fail|badmac] [TradeNo]");
  process.exit(2);
}
const params = {
  MerchantID: ECPAY_STAGE_TEST_CONFIG.merchantId,
  MerchantTradeNo: tradeNo,
  StoreID: "",
  RtnCode: kind === "fail" ? "10100058" : "1",
  RtnMsg: kind === "fail" ? "付款失敗" : "交易成功",
  TradeNo: ecpayNo,
  TradeAmt: String(amt),
  PaymentDate: "2026/11/27 23:40:00",
  PaymentType: "Credit_CreditCard",
  PaymentTypeChargeFee: "0",
  TradeDate: "2026/11/27 23:39:00",
  SimulatePaid: kind === "simulate" ? "1" : "0",
  CustomField1: "",
  CustomField2: "",
  CustomField3: "",
  CustomField4: "",
};
params.CheckMacValue =
  kind === "badmac"
    ? "0".repeat(64)
    : await computeCheckMacValue(params, ECPAY_STAGE_TEST_CONFIG.hashKey, ECPAY_STAGE_TEST_CONFIG.hashIv);
const resp = await fetch(`${origin}/api/pay/ecpay-return`, {
  method: "POST",
  headers: { "Content-Type": "application/x-www-form-urlencoded" },
  body: new URLSearchParams(params).toString(),
});
console.log(`${kind} TradeAmt=${amt} -> ${resp.status} ${await resp.text()}`);
