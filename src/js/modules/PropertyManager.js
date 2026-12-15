import EnchantProperties from "./EnchantProperties.js";

export default class PropertyManager {
    constructor() {
        this.properties = EnchantProperties.getProperties();
    }

    // 获取所有属性
    getAllProperties() {
        return Object.values(this.properties);
    }

    // 根据ID获取属性
    getProperty(id) {
        return this.properties[id];
    }

    // 搜索属性
    searchProperties(query) {
        const lowerQuery = query.toLowerCase();
        return this.getAllProperties().filter(prop =>
            prop.nameChsFull.toLowerCase().includes(lowerQuery) ||
            prop.nameEnFull.toLowerCase().includes(lowerQuery) ||
            prop.nameChsAbbr.toLowerCase().includes(lowerQuery) ||
            prop.nameEnAbbr.toLowerCase().includes(lowerQuery) ||
            prop.description.toLowerCase().includes(lowerQuery)
        );
    }
}