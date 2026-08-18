import "./hhFixtureCorpusSmoke";
import "./deepseekFixtureCorpusSmoke";
import "./deepseekStageFixtureContractsSmoke";

console.log(JSON.stringify({ smoke: "fixture_contracts", status: process.exitCode ? "failed" : "passed" }));
