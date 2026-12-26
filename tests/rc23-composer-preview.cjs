// Run with NODE_PATH pointing at isolated React, RN Web, Lucide, esbuild and playwright-core.
const { chromium } = require("playwright-core");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const output = "outputs/CB-RC23-UI/";
async function run() {
  const result = await require("esbuild").build({
    stdin: {
      contents: `
 import React,{useState} from 'react'
 import {createRoot} from 'react-dom/client'
 import {ComposerBar} from './client/composer-bar'
 function App(){
 const [mode,setMode]=useState("normal")
 window.switchMode=setMode
 const [menu,open]=useState()
 const [choice,change]=useState()
 const [forbid,permission]=useState(true)
 const [model,select]=useState("alpha")
 const [draft,edit]=useState("QA")
 const models=[{id:"alpha",provider:"codex",label:"QA-A",model:mode==="native"||matchMedia("(width:816px)").matches?"gpt-6.2-sol":"QA-A",thinkingOptions:[{id:"low",label:"Low"},{id:"high",label:"高"}],defaultThinkingOptionId:"low",fastModeSupported:true,contextWindowMaxTokens:1000},{id:"beta",label:"Beta",model:"Beta"}]
 const dark=matchMedia("(prefers-color-scheme: dark)").matches
 const colors={surface1:dark?"#1e2020":"white",surface2:dark?"#39393e":"#eeeef0",foreground:dark?"white":"#17171b",foregroundMuted:dark?"#a8acac":"#555",accent:dark?"white":"#17171b",accentForeground:dark?"black":"white",border:dark?"#454549":"#ddd"}
 return <main style={{padding:matchMedia("(max-width:520px)").matches?9:11,borderRadius:matchMedia("(max-width:520px)").matches?26:16,background:colors.surface1,margin:"5px 8px"}}>
 <textarea style={{height:66,outline:"none",resize:"none",fontFamily:"system-ui",padding:8,width:"92%",background:"transparent",color:colors.foreground,border:0,fontSize:14}} value={draft} onChange={e=>edit(e.target.value)}/>
 <ComposerBar theme={{colors}} usage={mode==="private"?undefined:{provider:"alpha",tokens:250,maxTokens:1000}} models={models} model={models.find(x=>x.id===model)} menu={menu} open={open} choice={choice} change={change} select={id=>{select(id);change(undefined)}} forbid={forbid} permission={permission} policy="项目 · 自动审查" privateMode={mode==="private"} blockedReason={mode==="blocked"?"权限上限无法确认":undefined} projectTask={mode==="local"} customizedDisabled={mode==="remote"} canPick supported attach={()=>window.action="file"} mic={()=>window.action="voice"} disabled={!draft} send={()=>{window.sent.push({draft,choice});edit("")}}/>
 </main>
 }
 window.sent=[]
 createRoot(document.querySelector("#root")).render(<App/>)
 `,
      loader: "tsx",
      resolveDir: process.cwd(),
    },
    alias: { react: process.env.NODE_PATH + "/react" },
    nodePaths: [process.env.NODE_PATH],
    bundle: true,
    write: false,
    jsx: "automatic",
    plugins: [
      {
        name: "preview",
        setup(build) {
          build.onResolve({ filter: /^react-native$/ }, () => ({
            path: require.resolve("react-native-web"),
          }));
          build.onResolve({ filter: /^@getpaseo\/plugin\/client\/ui$/ }, () => ({
            path: "sdk",
            namespace: "ui",
          }));
          build.onLoad({ filter: /.*/, namespace: "ui" }, () => ({
            resolveDir: process.cwd(),
            loader: "tsx",
            contents: `
 import {ChevronDown,ChevronUp,Plus,Atom,Brain,Bot,Zap,Circle,Mic,ArrowUp,Check} from "lucide-react"
 export {ScrollView} from 'react-native-web'
 const icons={ChevronDown,ChevronUp,Plus,Atom,Brain,Bot,Zap,Circle,Mic,ArrowUp,Check}
 export function ProviderIcon({provider,...props}){return <Atom aria-label={provider} {...props}/>}
 export function Icon({name,...props}){const Component=icons[name];return <Component {...props}/>}
 `,
          }));
        },
      },
    ],
  });
  const browser = await chromium.launch({
    executablePath: "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    args: ["--disable-background-networking"],
  });
  try {
    for (const [width, colorScheme] of [
      [390, "dark"],
      [1160, "dark"],
      [816, "dark"],
      [720, "light"],
    ]) {
      const page = await browser.newPage({
        viewport: { width, height: width === 390 ? 844 : 420 },
        hasTouch: width === 390,
        colorScheme,
      });
      page.setDefaultTimeout(2500);
      page.on("pageerror", (e) => console.error(e.message));
      await page.setContent(
        "<style>body{margin:0;font-family:system-ui;background:" +
          (false ? "#121215" : "#fafafa") +
          '}</style><div id="root"></div>',
      );
      await page.addScriptTag({ content: result.outputFiles[0].text });
      const profile =
        width === 390 ? "narrow" : width === 1160 ? "wide" : width === 816 ? "codex-wide" : "light";
      const btn = (name) => page.getByRole("button", { name, exact: true });
      const click = (name) => btn(name).click();
      await btn("发送").waitFor();
      await page.waitForTimeout(160);
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width);
      await page.getByText("25%").waitFor();
      await page.locator("textarea").focus();
      await page.keyboard.press("Tab");
      assert.equal(await btn("添加本机问答附件").evaluate((el) => el === document.activeElement), true);
      await page.keyboard.press("Tab");
      await page.keyboard.press("Enter");
      await btn("刷新模型列表").waitFor();
      await page.keyboard.press("Escape");
      await page.mouse.move(1, 1);
      assert.equal(
        await page
          .getByText(width === 390 ? "QA-A Low" : width === 816 ? "gpt-6.2-sol" : "QA-A", { exact: true })
          .count(),
        1,
      );
      const expected = width === 390 ? 5 : 8;
      assert.equal(await page.getByRole("button").count(), expected);
      await page.evaluate(() => {
        window.geometry = [...document.querySelectorAll("[role=button]")].map((el) => {
          const { x, y, width, height } = el.getBoundingClientRect();
          return { label: el.getAttribute("aria-label"), x, y, width, height };
        });
      });
      fs.writeFileSync(
        output + profile + "-geometry.json",
        JSON.stringify(await page.evaluate(() => window.geometry), null, 2),
      );
      await page.screenshot({
        clip: { x: 0, y: 0, width, height: width === 390 ? 130 : 126 },
        path: output + profile + ".png",
      });
      assert.equal((await btn("发送").boundingBox()).height, width === 390 ? 36 : 28);
      const modelBtn = width === 816 ? "选择模型（gpt-6.2-sol）" : "选择模型（QA-A）";
      const grouped = async (desktop, mobile) => {
        if (width === 390) {
          await click(modelBtn);
          await click(mobile);
        } else await click(desktop);
      };
      if (width === 390) {
        await page.evaluate(() => window.switchMode("native"));
        await page.getByText("gpt-6.2-sol Low").waitFor();
        await page.screenshot({
          clip: { x: 0, y: 0, width, height: 130 },
          path: output + "codex-narrow.png",
        });
        await page.evaluate(() => window.switchMode("normal"));
      }
      await grouped("思考程度", "思考程度 · Low");
      await click("高");
      await grouped("项目权限", "项目权限 · 仅问答");
      await page.screenshot({ path: output + profile + "-permission.png" });

      await click("项目 · 自动审查");
      await grouped("项目权限", "项目权限 · 项目 · 自动审查");
      assert.equal(await btn("项目 · 自动审查").getAttribute("aria-selected"), "true");
      await page.keyboard.press("Escape");
      await page.evaluate(() => window.switchMode("remote"));
      if (width === 390) await click(modelBtn);
      const remote = width === 390 ? "加速 · 默认" : "仅支持本机问答和本机新任务";
      assert.equal(await btn(remote).last().getAttribute("aria-disabled"), "true");
      await page.keyboard.press("Escape");
      await page.evaluate(() => window.switchMode("local"));

      await grouped("加速", "加速 · 默认");
      await page.getByText("快速模式会增加用量").waitFor();
      await click("正常");
      await grouped("加速", "加速 · 正常");
      await page.screenshot({ path: output + profile + "-fast.png" });
      await click("模型默认");
      await grouped("加速", "加速 · 默认");
      await click("快速");
      await grouped("加速", "加速 · 快速");
      assert.equal(await btn("快速").getAttribute("aria-selected"), "true");
      await page.keyboard.press("Escape");
      await page.evaluate(() => window.switchMode("normal"));
      if (width === 720) {
        await btn("上下文窗口详情").hover();
        await page.getByText(/上次已完成问答/).waitFor();
      }
      await click("上下文窗口详情");
      await page.getByText(/250 \/ 1,?000/).waitFor();
      await page.screenshot({ path: output + profile + "-context.png" });
      await click("附带历史与记忆");
      await page.evaluate(() => window.switchMode("private"));
      await click("上下文窗口详情");
      assert.equal(await page.getByText("25%").count(), 0);
      assert.equal(await btn("附带历史与记忆").getAttribute("aria-disabled"), "true");
      await page.screenshot({ path: output + profile + "-private.png" });
      await page.keyboard.press("Escape");
      await page.mouse.move(2, 2);
      await page.screenshot({ path: output + profile + "-attachment.png" });
      await page.evaluate(() => window.switchMode("blocked"));
      await grouped("项目权限", "项目权限 · 项目 · 自动审查");
      assert.equal(await btn("项目 · 自动审查").getAttribute("aria-disabled"), "true");
      await page.screenshot({ path: output + profile + "-blocked.png" });
      await page.keyboard.press("Escape");
      await page.evaluate(() => window.switchMode("normal"));
      await click("添加本机问答附件");
      assert.equal(await page.evaluate(() => window.action), "file");
      await click("开始听写");
      assert.equal(await page.evaluate(() => window.action), "voice");
      await click("发送");
      assert.deepEqual(await page.evaluate(() => window.sent[0].choice), {
        thinkingOptionId: "high",
        fastMode: true,
        includeContext: false,
      });
      assert.equal(await btn("发送").getAttribute("aria-disabled"), "true");
      await click(modelBtn);
      await page.keyboard.press("Escape");
      assert.equal(await btn("刷新模型列表").count(), 0);
      await click(modelBtn);
      await click("Beta");
      await click("上下文窗口详情");
      await page.getByText(/已用量暂无数据/).waitFor();
      await page.screenshot({ path: output + profile + "-switch.png" });
      await page.keyboard.press("Escape");
      assert.equal(await page.getByText("25%").count(), 0);
      if (width !== 390) assert.equal(await btn("模型未提供加速").getAttribute("aria-disabled"), "true");
      console.log(profile, "passed");
      await page.close();
    }
  } finally {
    await browser.close();
  }
}
run().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
