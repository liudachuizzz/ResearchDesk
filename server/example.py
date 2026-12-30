"""Tiny synthetic pair classifier. No real dataset, no replication claims."""

import argparse
import json
import random

import torch
from torch import nn

parser = argparse.ArgumentParser()
parser.add_argument("--epochs", type=int, default=5)
parser.add_argument("--seed", type=int, default=17)
parser.add_argument("--lr", type=float, default=0.01)
parser.add_argument("--device", choices=["cpu", "cuda", "auto"], default="auto")
args = parser.parse_args()
torch.manual_seed(args.seed)
random.seed(args.seed)
device = (
    args.device
    if args.device != "auto"
    else ("cuda" if torch.cuda.is_available() else "cpu")
)


# BEGIN MODEL
class PairClassifier(nn.Module):
    def __init__(self):
        super().__init__()
        self.projection = nn.Linear(8, 16)
        self.activation = nn.ReLU()
        self.head = nn.Linear(16, 2)

    def forward(self, pairs):
        x = self.projection(pairs)
        x = self.activation(x)
        return self.head(x)


# END MODEL

# Independent synthetic inputs mimic precomputed pair features.
samples = torch.randn(320, 8, device=device)
targets = ((samples[:, 0] - samples[:, 4]) * samples[:, 1] + samples[:, 5] > 0).long()
model = PairClassifier().to(device)
optimizer = torch.optim.AdamW(model.parameters(), lr=args.lr)
print(
    json.dumps(
        {
            "torch": str(torch.__version__),
            "device": device,
            "seed": args.seed,
            "parameters": sum(p.numel() for p in model.parameters()),
            "data": "synthetic-320",
        }
    ),
    flush=True,
)
history = []
for epoch in range(args.epochs):
    model.train()
    logits = model(samples[:256])
    assert logits.shape == (256, 2)
    loss = nn.functional.cross_entropy(logits, targets[:256])
    assert torch.isfinite(loss)
    optimizer.zero_grad()
    loss.backward()
    optimizer.step()
    model.eval()
    with torch.no_grad():
        pred = model(samples[256:]).argmax(1)
        truth = targets[256:]
        tp = ((pred == 1) & (truth == 1)).sum().item()
        precision = tp / max(pred.sum().item(), 1)
        recall = tp / max(truth.sum().item(), 1)
        row = {
            "epoch": epoch + 1,
            "loss": round(loss.item(), 5),
            "precision": round(precision, 5),
            "recall": round(recall, 5),
            "f1": round(2 * precision * recall / max(precision + recall, 1e-9), 5),
        }
        print(json.dumps(row), flush=True)
        history.append(row)
    torch.save(
        {
            "state_dict": model.state_dict(),
            "optimizer": optimizer.state_dict(),
            "epoch": epoch + 1,
        },
        "latest.pt",
    )
    with open("metrics.json", "w", encoding="utf-8") as out:
        json.dump(history, out)
