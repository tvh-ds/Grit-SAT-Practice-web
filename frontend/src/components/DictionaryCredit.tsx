import type { DictionarySource } from "../lib/types";

export default function DictionaryCredit({ source }: { source: DictionarySource }) {
  return <span>Merriam-Webster’s {source === "learners" ? "Learner’s" : <>Collegiate<sup>®</sup></>} Dictionary</span>;
}
