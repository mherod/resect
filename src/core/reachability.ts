/** Iterative traversal with one visit per node, including cycles and duplicate roots. */
export function reachableNodes<T>(
	roots: Iterable<T>,
	neighbors: (node: T) => Iterable<T>
): Set<T> {
	const visited = new Set(roots);
	const queue = [...visited];
	for (const current of queue) {
		for (const next of neighbors(current)) {
			if (!visited.has(next)) {
				visited.add(next);
				queue.push(next);
			}
		}
	}
	return visited;
}
