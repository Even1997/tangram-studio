// This host ships the Office editors. Only optional providers belong in the marketplace.
class StudioMarket {
  constructor(providers = {}) {
    this.providers = new Map(Object.entries(providers));
    for (const builtin of ['ppt','word','excel']) {
      if (this.providers.has(builtin)) throw Error('内置编辑器不能注册为可选组件');
    }
  }
  async list(refresh = false) {
    const rows = await Promise.all([...this.providers.values()].map(p => refresh ? p.refresh() : p.list()));
    return rows.flat();
  }
  async change(id,action) {
    const provider = this.providers.get(id);
    if (!provider) throw Error('未找到可选组件');
    await provider.change(id,action);
    return this.list();
  }
  get size() { return this.providers.size; }
  ownsCommand(name) { return typeof name === 'string' && this.providers.has(name.split('.')[0]); }
  withMcp(use) {
    const providers = [...this.providers.values()];
    const visit = (index,snapshots) => index === providers.length ? use(snapshots)
      : providers[index].withMcp(snapshot => visit(index+1,[...snapshots,snapshot]));
    return visit(0,[]);
  }
}
module.exports = {StudioMarket};
