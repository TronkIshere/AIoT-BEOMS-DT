"""Run opt-in preflight, pinned single-adapter QLoRA, inference and export."""

import json
import platform
import shutil
from argparse import ArgumentParser
from hashlib import file_digest
from importlib.metadata import PackageNotFoundError, version
from pathlib import Path
from time import perf_counter

from .datasets import load_dataset

CONFIG = Path(__file__).with_name("qlora.json")
TASKS = ("monitoring", "datamate")
PACKAGES = ("torch", "transformers", "accelerate", "peft", "bitsandbytes")


def preflight(target):
    versions = {}
    for name in PACKAGES:
        try:
            versions[name] = version(name)
        except PackageNotFoundError:
            versions[name] = None
    gpu = []
    problem = None
    if versions["torch"]:
        try:
            import torch

            if torch.cuda.is_available():
                gpu = [
                    {
                        "name": torch.cuda.get_device_name(index),
                        "vram_bytes": torch.cuda.get_device_properties(index).total_memory,
                    }
                    for index in range(torch.cuda.device_count())
                ]
            if getattr(torch.version, "hip", None):
                problem = "This pinned NF4 training path requires NVIDIA CUDA."
        except (ImportError, RuntimeError, OSError) as error:
            problem = str(error)
    return {
        "python": platform.python_version(),
        "system": platform.platform(),
        "free_bytes": shutil.disk_usage(target).free,
        "packages": versions,
        "cuda_devices": gpu,
        "problem": problem,
        "cuda_candidate": bool(gpu) and not problem and all(versions.values()),
    }


def _encoded(messages, tokenizer, maximum):
    prefix = tokenizer.apply_chat_template(
        messages[:-1], tokenize=True, add_generation_prompt=True, return_dict=False
    )
    sequence = tokenizer.apply_chat_template(
        messages, tokenize=True, add_generation_prompt=False, return_dict=False
    )
    if sequence[: len(prefix)] != prefix or len(sequence) <= len(prefix):
        raise ValueError("chat template cannot isolate the assistant tokens")
    if len(sequence) > maximum:
        raise ValueError(
            f"sample uses {len(sequence)} tokens, configured maximum is {maximum}; review lengths before training"
        )
    return {"input_ids": sequence, "labels": [-100] * len(prefix) + sequence[len(prefix) :]}


def _prepare(config, allow_download):
    diagnostic = preflight(Path.cwd())
    if not diagnostic["cuda_candidate"]:
        raise SystemExit(f"Pinned training/runtime environment unavailable. Run preflight. {diagnostic}")
    if allow_download and diagnostic["free_bytes"] < 12 * 1024**3:
        raise SystemExit(
            "Allow at least 12 GiB free in the execution volume and verify the model cache volume has space."
        )
    import torch
    from transformers import AutoModelForCausalLM, AutoTokenizer, BitsAndBytesConfig

    dtype = torch.bfloat16 if torch.cuda.is_bf16_supported() else torch.float16
    tokenizer = AutoTokenizer.from_pretrained(
        config["base_model"],
        revision=config["tokenizer_revision"],
        local_files_only=not allow_download,
        trust_remote_code=False,
    )
    if tokenizer.pad_token_id is None:
        tokenizer.pad_token = tokenizer.eos_token
    quantization = BitsAndBytesConfig(
        load_in_4bit=True,
        bnb_4bit_quant_type="nf4",
        bnb_4bit_use_double_quant=True,
        bnb_4bit_compute_dtype=dtype,
    )
    model = AutoModelForCausalLM.from_pretrained(
        config["base_model"],
        revision=config["base_revision"],
        quantization_config=quantization,
        device_map={"": 0},
        local_files_only=not allow_download,
        trust_remote_code=False,
    )
    return model, tokenizer, dtype


def train(config, task, dataset, output, allow_download):
    manifest, splits = load_dataset(dataset)
    model, tokenizer, dtype = _prepare(config, allow_download)
    import torch
    from peft import LoraConfig, get_peft_model, prepare_model_for_kbit_training
    from transformers import Trainer, TrainingArguments, set_seed

    if output.exists() and any(output.iterdir()):
        raise SystemExit("Select an empty training output directory.")
    set_seed(config["seed"])
    model.config.use_cache = False
    model = prepare_model_for_kbit_training(model, use_gradient_checkpointing=True)
    model = get_peft_model(
        model,
        LoraConfig(
            r=config["lora_rank"],
            lora_alpha=config["lora_alpha"],
            lora_dropout=config["lora_dropout"],
            target_modules=config["target_modules"],
            task_type="CAUSAL_LM",
        ),
    )
    selected = {
        name: [
            _encoded(row["messages"], tokenizer, config["max_length"])
            for row in splits[name]
            if row["task"] == task
        ]
        for name in ("train", "validation")
    }
    lengths = {
        name: {
            "min": min(len(row["input_ids"]) for row in rows),
            "max": max(len(row["input_ids"]) for row in rows),
        }
        for name, rows in selected.items()
    }

    def collate(rows):
        length = max(len(row["input_ids"]) for row in rows)
        pads = [length - len(row["input_ids"]) for row in rows]
        return {
            "input_ids": torch.tensor(
                [
                    row["input_ids"] + [tokenizer.pad_token_id] * pad
                    for row, pad in zip(rows, pads, strict=True)
                ]
            ),
            "labels": torch.tensor(
                [row["labels"] + [-100] * pad for row, pad in zip(rows, pads, strict=True)]
            ),
            "attention_mask": torch.tensor(
                [[1] * len(row["input_ids"]) + [0] * pad for row, pad in zip(rows, pads, strict=True)]
            ),
        }

    batch_size = config["per_device_batch_size"]
    arguments = TrainingArguments(
        output_dir=str(output / "checkpoints"),
        num_train_epochs=config["epochs"],
        learning_rate=config["learning_rate"],
        per_device_train_batch_size=batch_size,
        per_device_eval_batch_size=batch_size,
        gradient_accumulation_steps=config["gradient_accumulation_steps"],
        gradient_checkpointing=True,
        gradient_checkpointing_kwargs={"use_reentrant": False},
        seed=config["seed"],
        optim="paged_adamw_8bit",
        bf16=dtype == torch.bfloat16,
        fp16=dtype == torch.float16,
        report_to="none",
        eval_strategy="epoch",
        save_strategy="no",
    )
    trainer = Trainer(
        model=model,
        args=arguments,
        train_dataset=selected["train"],
        eval_dataset=selected["validation"],
        data_collator=collate,
    )
    metrics = trainer.train().metrics
    adapter = output / "adapter"
    model.save_pretrained(adapter, safe_serialization=True)
    (adapter / "training.json").write_text(
        json.dumps(
            {
                "task": task,
                "config": config,
                "token_lengths": lengths,
                "dataset": manifest,
                "environment": preflight(Path.cwd()),
                "training_metrics": metrics,
            },
            indent=2,
        )
        + "\n",
        encoding="utf-8",
    )


def infer(config, args):
    _, splits = load_dataset(args.dataset)
    model, tokenizer, _ = _prepare(config, args.allow_download)
    import torch

    if args.adapter:
        from peft import PeftModel

        training = json.loads((args.adapter / "training.json").read_text(encoding="utf-8"))
        if training["task"] != args.task or any(
            training["config"][key] != config[key]
            for key in ("base_model", "base_revision", "tokenizer_revision")
        ):
            raise ValueError("incompatible adapter metadata")
        model = PeftModel.from_pretrained(model, args.adapter, is_trainable=False)
    model.eval()
    rows = [row for row in splits[args.split] if row["task"] == args.task]
    if args.limit:
        rows = rows[: args.limit]
    args.output.parent.mkdir(parents=True, exist_ok=True)
    with args.output.open("x", encoding="utf-8") as handle, torch.inference_mode():
        for row in rows:
            messages = list(row["messages"][:-1])
            if args.retrieval:
                from .datamate import DOCS

                payload = {"request": json.loads(messages[-1]["content"]), "reference_documents": list(DOCS)}
                messages[-1] = {"role": "user", "content": json.dumps(payload, ensure_ascii=False)}
            inputs = tokenizer.apply_chat_template(
                messages, tokenize=True, add_generation_prompt=True, return_dict=True, return_tensors="pt"
            ).to("cuda:0")
            if inputs["input_ids"].shape[-1] > config["max_length"]:
                raise ValueError("inference input exceeds configured context")
            start = perf_counter()
            result = model.generate(**inputs, max_new_tokens=config["max_new_tokens"], do_sample=False)
            latency = perf_counter() - start
            text = tokenizer.decode(result[0][inputs["input_ids"].shape[-1] :], skip_special_tokens=True)
            try:
                prediction = json.loads(text)
            except ValueError:
                prediction = None
            handle.write(
                json.dumps(
                    {
                        "id": row["id"],
                        "prediction": prediction,
                        "elapsed_seconds": round(latency, 4),
                        "max_torch_bytes": torch.cuda.max_memory_allocated(0),
                    },
                    ensure_ascii=False,
                )
                + "\n"
            )


def export(adapter, output):
    required = ("adapter_config.json", "adapter_model.safetensors", "training.json")
    if not all((adapter / name).is_file() for name in required):
        raise ValueError("expected one PEFT adapter and training record")
    output.mkdir(parents=True, exist_ok=False)
    checksums = {}
    for name in required:
        asset = shutil.copyfile(adapter / name, output / name)
        with asset.open("rb") as handle:
            checksums[name] = file_digest(handle, "sha256").hexdigest()
    training = json.loads((output / "training.json").read_text(encoding="utf-8"))
    config = training["config"]
    registry = {
        "id": f"energy-{training['task']}-v1",
        "adapter_id": f"energy-{training['task']}-v1",
        "model_id": config["base_model"],
        "base_revision": config["base_revision"],
        "tokenizer_revision": config["tokenizer_revision"],
        "adapter_checksum": checksums["adapter_model.safetensors"],
        "checksums": checksums,
        "dataset_version": training["dataset"]["version"],
        "training_config": config,
        "evaluation_result": None,
        "runtime": {
            "mode": "experimental_adapter",
            "runtime": "Transformers + PEFT",
            "quantization": config["quantization"],
        },
        "output_schema_version": config["schema_version"],
        "prompt_version": config["prompt_version"],
        "status": "CANDIDATE",
    }
    (output / "registry-entry.json").write_text(json.dumps(registry, indent=2) + "\n", encoding="utf-8")


if __name__ == "__main__":
    parser = ArgumentParser(description=__doc__)
    command = parser.add_subparsers(dest="command", required=True)
    environment = command.add_parser("preflight")
    environment.add_argument("--volume", type=Path, default=Path.cwd())
    package = command.add_parser("export")
    package.add_argument("adapter", type=Path)
    package.add_argument("output", type=Path)
    for action in ("train", "infer"):
        subparser = command.add_parser(action)
        subparser.add_argument("task", choices=TASKS)
        subparser.add_argument("dataset", type=Path)
        subparser.add_argument("output", type=Path)
        subparser.add_argument("--config", type=Path, default=CONFIG)
        subparser.add_argument("--allow-download", action="store_true")
        if action == "infer":
            subparser.add_argument("--adapter", type=Path)
            subparser.add_argument("--split", choices=("validation", "test"), default="validation")
            subparser.add_argument("--limit", type=int)
            subparser.add_argument("--retrieval", action="store_true")
    args = parser.parse_args()
    if args.command == "preflight":
        print(json.dumps(preflight(args.volume), indent=2))
    elif args.command == "export":
        export(args.adapter, args.output)
    else:
        config = json.loads(args.config.read_text(encoding="utf-8"))
        if args.command == "train":
            train(config, args.task, args.dataset, args.output, args.allow_download)
        else:
            infer(config, args)
