import { NextResponse, type NextRequest } from "next/server";
import { BAILIAN_BASE_URL, BAILIAN_MODELS, getBailianConfiguration, getBailianModels, getSpeechConfiguration, saveBailianSettings } from "@/lib/bailian";
import { isLoopbackRequest, isSameOriginLoopback } from "@/lib/security";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export function GET(request: NextRequest) {
  if (!isLoopbackRequest(request)) {
    return NextResponse.json({ error: "仅允许本机访问。" }, { status: 403 });
  }

  try {
    const configuration = getBailianConfiguration();
    const models = getBailianModels();
    const speech = getSpeechConfiguration();
    return NextResponse.json(
      {
        provider: configuration?.billingMode === "token-plan" ? "阿里云百炼 Token Plan" : "阿里云百炼按量 API",
        billingMode: configuration?.billingMode ?? "unconfigured",
        region: "cn-beijing",
        baseURL: configuration?.baseURL ?? BAILIAN_BASE_URL,
        configured: Boolean(configuration),
        writingModel: models.writingModel,
        fastModel: models.fastModel,
        models: BAILIAN_MODELS,
        speech: speech ? { billingMode: speech.billingMode, model: speech.model, voice: speech.voice } : null,
      },
      { headers: { "cache-control": "no-store" } },
    );
  } catch (error) {
    const message = error instanceof Error ? error.message : "百炼配置无效。";
    return NextResponse.json({ error: message }, { status: 503 });
  }
}

export async function POST(request: NextRequest) {
  if (!isSameOriginLoopback(request)) {
    return NextResponse.json({ error: "请求来源无效。" }, { status: 403 });
  }
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "请求内容必须是 JSON。" }, { status: 400 });
  }
  if (!body || typeof body !== "object" || !("apiKey" in body) || typeof body.apiKey !== "string" ||
      !("writingModel" in body) || typeof body.writingModel !== "string" ||
      !("fastModel" in body) || typeof body.fastModel !== "string") {
    return NextResponse.json({ error: "请填写有效的模型设置。" }, { status: 400 });
  }
  if (!Object.hasOwn(BAILIAN_MODELS, body.writingModel) || !Object.hasOwn(BAILIAN_MODELS, body.fastModel) ||
      body.apiKey.length > 4096 || /[\r\n\0]/.test(body.apiKey)) {
    return NextResponse.json({ error: "模型或密钥格式无效。" }, { status: 400 });
  }
  try {
    saveBailianSettings({ apiKey: body.apiKey, writingModel: body.writingModel, fastModel: body.fastModel });
    return NextResponse.json({ ok: true }, { headers: { "cache-control": "no-store" } });
  } catch {
    return NextResponse.json({ error: "无法保存本机模型配置，请检查配置文件和目录权限。" }, { status: 500 });
  }
}