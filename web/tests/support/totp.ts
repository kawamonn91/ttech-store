import { generate } from "otplib";

const lastStep = new Map<string, number>();

/** 同じ秘密鍵で、前回と同じ時間枠(30秒)のコードを二度使わない(再利用を拒む実装に備える) */
export async function freshTotp(secret: string): Promise<string> {
  for (;;) {
    const step = Math.floor(Date.now() / 30000);
    if (lastStep.get(secret) !== step) {
      lastStep.set(secret, step);
      // otplib 13 は関数型の API(generate は Promise を返す)。既定は TOTP・SHA1・6桁・30秒
      return generate({ secret });
    }
    await new Promise((r) => setTimeout(r, 1000));
  }
}
