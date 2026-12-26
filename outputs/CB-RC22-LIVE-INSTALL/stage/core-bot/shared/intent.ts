// Natural-language restrictions may only tighten a request. They cannot
// establish effective permissions or override a structured read-only role.
export function requestsReadOnly(text = "") {
  return /^(?:请|麻烦)?(?:帮我)?(?:审查|审阅|评审)|^(?:please\s+)?review\s+(?:this\s+|the\s+)?(?:files?|code|diff|pr|changes?|repo|project)\b|只读|(?:只|仅)(?:分析|查|看|检查|审查|审阅|评审|做分析|做审查)|独立审查|(?:禁止|不要|不许|无需|不应|不准|别|不)(?:做|进行)?(?:任何)?(?:修改|改|写|动|编辑|变更|提交)|read[- ]?only|(?:do not|don't|no)\s+(?:edit|modif|writ|chang)/i.test(
    text,
  );
}
