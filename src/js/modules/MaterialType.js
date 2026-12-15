export default class MaterialType {
    static MATERIAL_TYPE_METAL = new MaterialType(0, "metal", "金属", "")
    static MATERIAL_TYPE_CLOTH = new MaterialType(1, "cloth", "布料", "")
    static MATERIAL_TYPE_BEAST = new MaterialType(2, "beast", "兽品", "")
    static MATERIAL_TYPE_WOOD = new MaterialType(3, "wood", "木材", "")
    static MATERIAL_TYPE_MEDICINE = new MaterialType(4, "medicine", "药品", "")
    static MATERIAL_TYPE_MANA = new MaterialType(5, "mana", "魔素", "")

    constructor(id, name, nameChsFull, nameEnFull) {
        this.id = id
        this.name = name
        this.nameChsFull = nameChsFull
        this.nameEnFull = nameEnFull
    }

    toString() {
        return `MATERIAL_TYPE_${this.id}`
    }
}