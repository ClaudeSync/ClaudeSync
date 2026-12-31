//! The phone app without its window, for tests: requests come in as JSON lines, events go out the same way.
//! `phone <folder> [relay]`; besides the interface's requests it knows "sleep", "wake" and "link <address>".
use claudesync::{pocket::Pocket, room::Net};
use std::io::{BufRead, Write};

fn main() -> anyhow::Result<()> {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let net = Net { relay: args.get(1).map(|r| r.parse()).transpose()? };
    let pocket = Pocket::new(args[0].clone().into(), "Test iPhone", net, |event| {
        let mut out = std::io::stdout().lock();
        let _ = writeln!(out, "{event}").and_then(|_| out.flush());
    })?;
    for line in std::io::stdin().lock().lines() {
        match line?.as_str() {
            "sleep" => pocket.sleep(),
            "wake" => pocket.wake(),
            l if l.starts_with("link ") => println!("{}", serde_json::json!({ "ev": "code", "code": Pocket::code_of(&l[5..]) })),
            text => if !pocket.command(text) { eprintln!("not understood: {text}") },
        }
    }
    Ok(())
}
